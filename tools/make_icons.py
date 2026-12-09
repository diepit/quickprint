r"""Vẽ biểu tượng app (ô xanh, tờ giấy trắng, chữ Q) ra icons/icon-192.png và icon-512.png.

Chạy bằng Python của app desktop: ..\.venv\Scripts\python.exe tools\make_icons.py
"""

from pathlib import Path

import pymupdf

OUT = Path(__file__).resolve().parent.parent / 'icons'
SIZE = 512


def draw() -> pymupdf.Document:
    doc = pymupdf.open()
    page = doc.new_page(width=SIZE, height=SIZE)
    blue = (0, 0x67 / 255, 0xC0 / 255)
    page.draw_rect(page.rect, color=blue, fill=blue, radius=0.18)
    paper = pymupdf.Rect(136, 92, 376, 420)
    page.draw_rect(paper, color=(1, 1, 1), fill=(1, 1, 1), radius=0.06)
    for i in range(4):
        y = 300 + i * 26
        page.draw_line((170, y), (342 - (i % 2) * 50, y), color=(0.75, 0.82, 0.9), width=10)
    page.insert_text((178, 262), 'Q', fontname='hebo', fontsize=190, color=blue)

    return doc


def main() -> None:
    OUT.mkdir(exist_ok=True)
    with draw() as doc:
        for size in (192, 512):
            pix = doc[0].get_pixmap(matrix=pymupdf.Matrix(size / SIZE, size / SIZE), alpha=False)
            pix.save(OUT / f'icon-{size}.png')


if __name__ == '__main__':
    main()
