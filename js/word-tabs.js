// Vị trí tab trong file Word: biểu mẫu tiếng Việt dùng tab rất nhiều ("Số lô: ........", "Người lập    Thủ kho").
// docx-preview tính sai khi sau tab không còn chữ (dòng chấm tràn khỏi lề), nên tự tính ở đây.

const MARK = 'qptabs';
const TWIP_TO_PX = 96 / 1440;

const byName = (root, name) => [...root.getElementsByTagName(name)];
const child = (element, name) => [...(element?.children ?? [])].find(item => item.tagName === name);

/** Các mốc tab ghi trong w:pPr: [{ position (twip), type, leader }]. */
const ownStops = properties =>
  [...(child(properties, 'w:tabs')?.children ?? [])].map(tab => ({
    position: Number(tab.getAttribute('w:pos')),
    type: tab.getAttribute('w:val') ?? 'left',
    leader: tab.getAttribute('w:leader') ?? 'none',
  }));

/** Mốc ở `own` đè lên mốc cùng vị trí của kiểu cha; loại 'clear' là bỏ mốc đó. */
const mergeStops = (inherited, own) => [
  ...inherited.filter(stop => !own.some(item => item.position === stop.position)),
  ...own.filter(stop => stop.type !== 'clear'),
];

/** Mốc tab theo từng kiểu đoạn (w:style), đã gộp kiểu cha. Khoá '' là kiểu mặc định. */
export const styleStops = stylesXml => {
  const styles = new Map(
    (stylesXml ? byName(stylesXml, 'w:style') : [])
      .filter(style => style.getAttribute('w:type') === 'paragraph')
      .map(style => [style.getAttribute('w:styleId'), style]),
  );
  const resolve = (id, depth = 0) => {
    const style = styles.get(id);
    // Giới hạn độ sâu: file hỏng có thể có kiểu cha vòng tròn.
    if (!style || depth > 20) {
      return [];
    }

    return mergeStops(resolve(child(style, 'w:basedOn')?.getAttribute('w:val'), depth + 1), ownStops(child(style, 'w:pPr')));
  };
  const result = new Map([...styles.keys()].map(id => [id, resolve(id)]));
  const standard = [...styles].find(([, style]) => ['1', 'true'].includes(style.getAttribute('w:default')));
  result.set('', standard ? result.get(standard[0]) : []);

  return result;
};

/** Gắn mốc tab vào từng đoạn có tab, dưới dạng tên bookmark: docx-preview giữ lại thành id của một <span> rỗng. */
export const markTabStops = (xml, stops) => {
  byName(xml, 'w:p').forEach((paragraph, index) => {
    const hasTab = byName(paragraph, 'w:tab').some(tab => tab.parentNode.tagName === 'w:r');
    if (!hasTab) {
      return;
    }
    const properties = child(paragraph, 'w:pPr');
    const style = child(properties, 'w:pStyle')?.getAttribute('w:val') ?? '';
    const list = mergeStops(stops.get(style) ?? [], ownStops(properties)).filter(stop => stop.type !== 'bar');
    const bookmark = xml.createElementNS(paragraph.namespaceURI, 'w:bookmarkStart');
    bookmark.setAttributeNS(paragraph.namespaceURI, 'w:id', String(900000 + index));
    bookmark.setAttributeNS(
      paragraph.namespaceURI,
      'w:name',
      [MARK, ...list.map(stop => `${stop.type},${stop.leader},${stop.position}`)].join(';'),
    );
    paragraph.insertBefore(bookmark, properties ? properties.nextSibling : paragraph.firstChild);
  });
};

const LEADERS = { dot: 'dotted', middleDot: 'dotted', hyphen: 'dashed', underscore: 'solid', heavy: 'solid' };

const isUnderlined = (element, paragraph) => {
  for (let node = element.parentElement; node && node !== paragraph; node = node.parentElement) {
    if (getComputedStyle(node).textDecorationLine.includes('underline')) {
      return true;
    }
  }

  return false;
};

/** Bề rộng phần chữ sau `tab` tới tab kế tiếp hoặc hết đoạn (để canh phải / canh giữa vào mốc). */
const widthAfter = (tab, next, paragraph) => {
  const range = tab.ownerDocument.createRange();
  range.setStartAfter(tab);
  if (next) {
    range.setEndBefore(next);
  } else {
    range.setEnd(paragraph, paragraph.childNodes.length);
  }
  const line = tab.getBoundingClientRect();
  const rects = [...range.getClientRects()].filter(rect => rect.width > 0 && rect.top < line.bottom + 4 && rect.bottom > line.top - 4);

  return rects.length > 0 ? Math.max(...rects.map(rect => rect.right)) - Math.min(...rects.map(rect => rect.left)) : 0;
};

const layoutParagraph = (paragraph, tabs, defaultStep) => {
  const mark = paragraph.querySelector(`[id^="${MARK}"]`);
  const stops = (mark?.id.split(';').slice(1) ?? [])
    .map(text => text.split(','))
    .map(([type, leader, position]) => ({ type, leader, x: Number(position) * TWIP_TO_PX }));
  const style = getComputedStyle(paragraph);
  const box = paragraph.getBoundingClientRect();
  // Word tính mốc từ lề trang (hoặc mép ô bảng), không tính từ chỗ thụt của đoạn.
  const indent = parseFloat(style.marginLeft) || 0;
  const origin = box.left - indent;
  if (parseFloat(style.textIndent) < 0) {
    stops.push({ type: 'left', leader: 'none', x: indent }); // đoạn thụt treo: chỗ thụt cũng là một mốc
  }
  stops.sort((a, b) => a.x - b.x);
  const last = stops.at(-1)?.x ?? 0;
  tabs.forEach(tab => {
    tab.textContent = '';
    tab.style.cssText = 'display:inline-block;width:0';
  });
  tabs.forEach((tab, index) => {
    const x = tab.getBoundingClientRect().left - origin;
    const stop = stops.find(item => item.x > x + 1) ?? {
      type: 'left',
      leader: 'none',
      x: (Math.floor((Math.max(x, last) + 1) / defaultStep) + 1) * defaultStep,
    };
    const after = stop.type === 'left' ? 0 : widthAfter(tab, tabs[index + 1], paragraph);
    const shift = { right: after, end: after, decimal: after, center: after / 2 }[stop.type] ?? 0;
    // Không để tab đẩy chữ quá lề phải: trình duyệt sẽ bẻ xuống dòng, Word thì không.
    const room = box.right - origin - x - after - 0.5;
    const width = Math.max(0, Math.min(stop.x - x - shift, room));
    const line = LEADERS[stop.leader] ?? (isUnderlined(tab, paragraph) ? 'solid' : '');
    tab.style.cssText = `display:inline-block;width:${width}px;${line ? `border-bottom:1px ${line}` : ''}`;
  });
};

/** Đặt lại bề rộng mọi tab trong `host`. `defaultStep`: khoảng tab mặc định của file (px). */
export const layoutTabs = (host, defaultStep) => {
  const groups = new Map();
  for (const tab of host.querySelectorAll('.docx-tab-stop')) {
    const paragraph = tab.closest('p');
    if (paragraph) {
      groups.set(paragraph, [...(groups.get(paragraph) ?? []), tab]);
    }
  }
  groups.forEach((tabs, paragraph) => layoutParagraph(paragraph, tabs, defaultStep));
  // Số thứ tự thụt treo: chữ bắt đầu đúng chỗ thụt, như Word (thư viện để chữ dính ngay sau số).
  for (const paragraph of host.querySelectorAll('p[class*="docx-num-"]')) {
    const hanging = -parseFloat(getComputedStyle(paragraph).textIndent);
    if (hanging > 0) {
      paragraph.style.setProperty('--qp-hanging', `${hanging}px`);
    }
  }
};

/** CSS đi kèm layoutTabs, đặt trong tài liệu được vẽ. */
export const TAB_CSS =
  'p[class*="docx-num-"]::before{display:inline-block;min-width:var(--qp-hanging,0);text-indent:0;box-sizing:border-box}';
