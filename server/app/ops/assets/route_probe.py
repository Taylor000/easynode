#!/usr/bin/env python3
"""三网回程线路探测：从本机向电信/联通/移动目标做 ICMP 路由追踪，按途经骨干网判断线路。

需要 root（raw socket），只依赖 Python 3.6+ 标准库。
用法: route_probe.py [--json] [--hops] [--rounds N] [--no-asn] [--selftest]
路由器 IP 的 ASN 通过 Team Cymru whois 批量查询；--no-asn 时只用内置前缀。
"""
import argparse
import collections
import ipaddress
import json
import os
import select
import socket
import struct
import sys
import time

TARGETS = [
    ("telecom", "北京电信", "219.141.140.10"),
    ("telecom", "上海电信", "202.96.209.133"),
    ("telecom", "广州电信", "58.60.188.222"),
    ("unicom", "北京联通", "202.106.195.68"),
    ("unicom", "上海联通", "210.22.97.1"),
    ("unicom", "广州联通", "210.21.196.6"),
    ("mobile", "北京移动", "221.179.155.161"),
    ("mobile", "上海移动", "211.136.112.200"),
    ("mobile", "广州移动", "120.196.165.24"),
]
CARRIERS = collections.OrderedDict(
    [("telecom", "电信"), ("unicom", "联通"), ("mobile", "移动")])

# 骨干网专用网段，很多不在 BGP 中宣告，所以优先于 ASN 查询
PREFIXES = [(ipaddress.ip_network(p), a) for p, a in [
    ("59.43.0.0/16", 4809), ("202.97.0.0/16", 4134),
    ("219.158.0.0/16", 4837), ("218.105.0.0/16", 9929), ("210.51.0.0/16", 9929),
    ("221.183.0.0/16", 9808), ("221.176.0.0/16", 9808),
]]
# 仅在查不到 ASN 时使用。CMI 与 CMIN2 共用 223.120.0.0/16，实测后半段为 CMIN2
FALLBACK = [(ipaddress.ip_network("223.120.128.0/17"), 58807),
            (ipaddress.ip_network("223.118.0.0/15"), 58453),
            (ipaddress.ip_network("223.120.0.0/15"), 58453)]
# 这些 ASN 也用于省网，只有落在骨干网段（PREFIXES）内才算途经骨干
BACKBONE_ONLY = {4134, 4837}

LABELS = {4134: "163", 23764: "CTGNet", 9929: "9929", 4837: "4837",
          10099: "CUG", 58807: "CMIN2", 58453: "CMI", 9808: "CMNET"}
PREMIUM = {"CN2 GIA", "CN2 GT", "CTGNet", "9929", "CMIN2"}


def is_public(ip):
    return ipaddress.ip_address(ip).is_global


def lookup(table, ip):
    addr = ipaddress.ip_address(ip)
    return next((asn for net, asn in table if addr in net), None)


def classify(asns):
    """asns: 按跳数排列的 ASN（未知为 None）。返回线路名，无法识别时返回 None。"""
    path = [a for a in asns if a == 4809 or a in LABELS]
    if not path:
        return None
    first = path[0]
    # 国际段入口（CTGNet / CUG）之后若进入具体骨干，以骨干为准
    if first == 23764 and 4809 in path:
        first = 4809
    if first == 10099:
        first = next((a for a in path if a in (9929, 4837)), first)
    if first == 4809 or (first == 4134 and 4809 in path):
        return "CN2 GT" if 4134 in path else "CN2 GIA"
    return LABELS[first]


def backbone_asn(ip, asn):
    return None if asn in BACKBONE_ONLY and lookup(PREFIXES, ip) is None else asn


def merge_hops(rounds):
    """合并多轮结果：每个 TTL 取最先看到的节点，补上个别轮次未回应的跳。"""
    merged = {}
    for hops in rounds:
        for ttl, hop in hops.items():
            merged.setdefault(ttl, hop)
    return sorted(merged.items())


def checksum(data):
    if len(data) % 2:
        data += b"\0"
    total = sum(struct.unpack("!%dH" % (len(data) // 2), data))
    total = (total >> 16) + (total & 0xFFFF)
    total += total >> 16
    return ~total & 0xFFFF


def echo_packet(ident, seq, flow):
    """payload 抵消 seq 的变化，使同一轮校验和不变，避免 ECMP 把各跳分到不同路径。"""
    payload = struct.pack("!HH", ~seq & 0xFFFF, flow) + b"route-probe\0"
    head = struct.pack("!BBHHH", 8, 0, 0, ident, seq)
    return struct.pack("!BBHHH", 8, 0, checksum(head + payload), ident, seq) + payload


def parse_reply(pkt, ident):
    """返回 (seq, 是否到达目标)；与本次探测无关的包返回 None。"""
    ihl = (pkt[0] & 15) * 4
    icmp = pkt[ihl:]
    if len(icmp) < 8:
        return None
    if icmp[0] == 0:
        rid, seq = struct.unpack("!HH", icmp[4:8])
        return (seq, True) if rid == ident else None
    if icmp[0] not in (3, 11) or len(icmp) < 36:
        return None
    inner = icmp[8:]
    inner = inner[(inner[0] & 15) * 4:]
    if len(inner) < 8 or inner[0] != 8:
        return None
    rid, seq = struct.unpack("!HH", inner[4:8])
    return (seq, False) if rid == ident else None


def trace_round(sock, targets, ident, flow, max_ttl, wait):
    """同时追踪所有目标，返回 [{ttl: (ip, 是否到达)}]。"""
    hops = [dict() for _ in targets]

    def drain(timeout):
        end = time.monotonic() + timeout
        while True:
            left = end - time.monotonic()
            if left <= 0 or not select.select([sock], [], [], left)[0]:
                return
            pkt, addr = sock.recvfrom(2048)
            reply = parse_reply(pkt, ident)
            if reply:
                idx, ttl = divmod(reply[0], 64)
                if idx < len(targets) and 0 < ttl <= max_ttl:
                    hops[idx].setdefault(ttl, (addr[0], reply[1]))

    for ttl in range(1, max_ttl + 1):
        for idx, target in enumerate(targets):
            sock.setsockopt(socket.IPPROTO_IP, socket.IP_TTL, ttl)
            sock.sendto(echo_packet(ident, idx * 64 + ttl, flow), (target[2], 0))
            drain(0.005)
    drain(wait)
    return hops


def query_asns(ips):
    """Team Cymru 批量 whois；失败返回空字典，由内置前缀兜底。"""
    if not ips:
        return {}
    result = {}
    try:
        with socket.create_connection(("whois.cymru.com", 43), timeout=10) as s:
            s.sendall(("begin\n%s\nend\n" % "\n".join(sorted(ips))).encode())
            data = b""
            while True:
                chunk = s.recv(65536)
                if not chunk:
                    break
                data += chunk
    except OSError as e:
        print("ASN 查询失败，仅用内置前缀: %s" % e, file=sys.stderr)
        return {}
    for line in data.decode("utf-8", "replace").splitlines():
        parts = [p.strip() for p in line.split("|")]
        if len(parts) >= 2 and parts[0].split(" ")[0].isdigit():
            result[parts[1]] = int(parts[0].split(" ")[0])
    return result


def vote(labels):
    """多数票；返回 (线路, 得票数, 有效票数)。"""
    valid = [x for x in labels if x]
    if not valid:
        return None, 0, 0
    label, count = collections.Counter(valid).most_common(1)[0]
    return label, count, len(valid)


def probe(rounds, max_ttl, wait, use_asn):
    sock = socket.socket(socket.AF_INET, socket.SOCK_RAW, socket.IPPROTO_ICMP)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 1 << 20)
    ident = os.getpid() & 0xFFFF
    runs = [trace_round(sock, TARGETS, (ident + r) & 0xFFFF, r * 7919, max_ttl, wait)
            for r in range(rounds)]
    sock.close()

    unknown = {ip for run in runs for hops in run for ip, _ in hops.values()
               if is_public(ip) and lookup(PREFIXES, ip) is None}
    asn_map = query_asns(unknown) if use_asn else {}

    def asn_of(ip):
        if not is_public(ip):
            return None
        return lookup(PREFIXES, ip) or asn_map.get(ip) or lookup(FALLBACK, ip)

    results = []
    for idx, (carrier, name, ip) in enumerate(TARGETS):
        hops = merge_hops([run[idx] for run in runs])
        # 目标自身的 ASN 不代表途经骨干，不参与判断
        path = [(ttl, h, asn_of(h)) for ttl, (h, done) in hops if not done and h != ip]
        results.append({
            "carrier": carrier, "target": name, "ip": ip,
            "label": classify([backbone_asn(h, a) for _, h, a in path]),
            "reached": any(done for _, (_, done) in hops),
            "hops": [{"ttl": t, "ip": h, "asn": a} for t, h, a in path],
        })
    summary = {}
    for carrier in CARRIERS:
        labels = [r["label"] for r in results if r["carrier"] == carrier]
        label, count, valid = vote(labels)
        summary[carrier] = {
            "label": label, "tier": None if not label else
            "premium" if label in PREMIUM else "standard",
            "votes": count, "valid": valid, "total": len(labels),
            "confident": count * 2 > valid,
        }
    return {"time": int(time.time()), "routes": summary, "targets": results}


def selftest():
    cases = [
        ([None, 4809, 4809, 4812], "CN2 GIA"), ([23764, 4809], "CN2 GIA"),
        ([4809, 4134], "CN2 GT"), ([2914, 4134, 4134], "163"), ([23764, 4134], "CTGNet"),
        ([174, 9929, 4837], "9929"), ([10099, 4837], "4837"), ([10099, 9929], "9929"),
        ([58807, 9808], "CMIN2"), ([58453, 9808], "CMI"), ([4837, 9808], "4837"),
        ([174, None, 3356], None), ([], None),
    ]
    for path, want in cases:
        assert classify(path) == want, (path, classify(path), want)
    a, b = echo_packet(7, 1, 3), echo_packet(7, 500, 3)
    assert checksum(a) == checksum(b) == 0 and a[2:4] == b[2:4]
    ip = b"\x45" + b"\0" * 19
    assert parse_reply(ip + b"\x0b\0\0\0\0\0\0\0" + ip + a, 7) == (1, False)
    assert parse_reply(ip + b"\0" + a[1:], 7) == (1, True)
    assert parse_reply(ip + b"\0" + a[1:], 8) is None
    assert lookup(PREFIXES, "59.43.1.1") == 4809
    assert lookup(FALLBACK, "223.120.197.29") == 58807
    assert lookup(FALLBACK, "223.120.22.17") == 58453
    assert backbone_asn("183.56.65.10", 4134) is None
    assert backbone_asn("202.97.1.1", 4134) == 4134
    assert backbone_asn("223.120.2.1", 58453) == 58453
    assert merge_hops([{1: "a", 3: "c"}, {1: "x", 2: "b"}]) == [(1, "a"), (2, "b"), (3, "c")]
    print("selftest ok")


def main():
    ap = argparse.ArgumentParser(description="三网回程线路探测")
    ap.add_argument("--json", action="store_true", help="输出 JSON（加 --hops 才含每一跳）")
    ap.add_argument("--hops", action="store_true", help="显示每一跳")
    ap.add_argument("--rounds", type=int, default=3)
    ap.add_argument("--max-ttl", type=int, default=30, choices=range(1, 64), metavar="1-63")
    ap.add_argument("--wait", type=float, default=2.0, help="每轮发完后的等待秒数")
    ap.add_argument("--no-asn", action="store_true", help="不查询外部 ASN 服务")
    ap.add_argument("--selftest", action="store_true")
    args = ap.parse_args()
    if args.selftest:
        return selftest()
    if args.rounds < 1:
        ap.error("--rounds 至少为 1")
    try:
        data = probe(args.rounds, args.max_ttl, args.wait, not args.no_asn)
    except PermissionError:
        sys.exit("需要 root 权限")
    if args.json:
        if not args.hops:
            for r in data["targets"]:
                del r["hops"]
        print(json.dumps(data))
        return
    for r in data["targets"]:
        print("%s  %-9s %s" % (r["target"], r["label"] or "未识别",
                               "" if r["reached"] else "(目标未回应)"))
        if args.hops:
            for h in r["hops"]:
                print("    %2d  %-15s %s" % (h["ttl"], h["ip"],
                                            "AS%d" % h["asn"] if h["asn"] else "-"))
    print("---")
    for c, s in data["routes"].items():
        print("%s: %s  (%d/%d%s)" % (CARRIERS[c], s["label"] or "未识别", s["votes"], s["total"],
                                     "" if s["confident"] else "，不确定"))


if __name__ == "__main__":
    main()
