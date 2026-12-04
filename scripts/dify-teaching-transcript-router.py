"""Select the teaching-assessment report path for transcripts and explicit requests."""

import re


def main(query):
    text = (query or "").strip()
    # Uploaded audio is sent by the site as text with this heading.
    has_transcript = re.search(
        r"(?m)^\s*(?:以下是)?[【\[（(]?(?:课堂)?"
        r"(?:音频转写稿?|录音转写稿?|转录文本|逐字稿|课堂实录)(?:[】\]）)，,]|\s*[：:]|\s*$)",
        text,
    )
    requests_report = re.search(
        r"(?:请|帮我|需要|开始|生成|撰写|整理|制作|输出|进行)"
        r"[^。！？\n]{0,24}(?:课堂评价|教学诊断|课堂诊断|教学评一体化|评课报告|评价报告|评估报告|分析优缺点)",
        text,
    )
    # A long classroom transcript is material for the report, even without a heading.
    return {"route": "report" if len(text) >= 1500 or has_transcript or requests_report else "classify"}
