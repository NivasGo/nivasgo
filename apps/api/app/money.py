"""All money is integer paise. Formatting happens only at the edges."""


def rupees(paise: int) -> str:
    """Indian digit grouping: 1234567 paise -> '₹12,345.67'; whole rupees drop the decimals."""
    negative = paise < 0
    rupee, p = divmod(abs(paise), 100)
    s = str(rupee)
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        s = ",".join(groups) + "," + tail
    out = f"₹{s}" + (f".{p:02d}" if p else "")
    return f"-{out}" if negative else out
