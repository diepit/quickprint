// Dựng file Word (.docx) thành các trang để xem trước và in, ngay trong trình duyệt.
// Trình duyệt không có Word: docx-preview đọc file ra HTML, rồi ở đây chia trang và vẽ từng trang lên canvas.
// Kết quả gần giống chứ không trùng khít bản mở bằng Word (thiếu font, khung vẽ phức tạp…).
// Thư viện (~175 KB) chỉ nạp khi mở file Word đầu tiên.
import { fetchText, once } from './lazy.js';
import { cutPositions, markPageFields, wordProblem } from './word-pages.js';
import { TAB_CSS, layoutTabs, markTabStops, styleStops } from './word-tabs.js';

const vendorUrl = file => new URL(`../vendor/docx/${file}`, import.meta.url).href;
const PX_TO_PT = 72 / 96;
const PRINT_DPI = 200; // như pdf-raster.js
const JPEG_QUALITY = 0.9;
// Trang Word đã ngắt sẵn mà ở đây dài hơn chút xíu (font, giãn dòng lệch vài px): thu nhỏ cho vừa,
// thay vì đẩy một hai dòng sang trang mới.
const MAX_SHRINK = 1.08;
// A4, lề 2,54 cm: cho file không ghi khổ giấy.
const DEFAULT_PAGE = { width: '595.3pt', minHeight: '841.9pt', padding: '72pt' };

const loadSources = once(() => Promise.all([fetchText(vendorUrl('jszip.min.js')), fetchText(vendorUrl('docx-preview.min.js'))]));

/**
 * Khung ẩn riêng cho mỗi file: CSS của app không lẫn vào tài liệu và ngược lại, xong thì bỏ cả khung.
 * Thư viện chạy trong khung nên `document` của nó là tài liệu trong khung.
 */
const openFrame = async () => {
  const sources = await loadSources();
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;left:-20000px;top:0;width:3000px;height:2000px;border:0;visibility:hidden';
  // Màn hình phóng 125%, 150%: viền bảng bị làm tròn khác đi, đo một đằng mà ảnh SVG (luôn 100%) vẽ một nẻo,
  // trang bị cắt ngang dòng. Phóng ngược lại để khung luôn đo ở 100%.
  frame.style.zoom = String(1 / window.devicePixelRatio);
  const loaded = new Promise(resolve => {
    frame.addEventListener('load', resolve, { once: true });
  });
  // Có doctype để dàn trang theo chuẩn, giống lúc vẽ lại bằng SVG.
  frame.srcdoc = '<!doctype html><html><head></head><body style="margin:0"></body></html>';
  document.body.append(frame);
  await loaded;
  const view = frame.contentWindow;
  // docx-preview hẹn 500 ms để tự đặt vị trí tab; ở đây layoutTabs làm việc đó nên bỏ lần hẹn này.
  view.setTimeout = () => 0;
  for (const source of sources) {
    const script = view.document.createElement('script');
    script.textContent = source;
    view.document.head.append(script);
  }

  return frame;
};

/** Đọc gói .docx: đánh dấu ô số trang ở đầu/chân trang và mốc tab, lấy số trang Word đã ghi lại lúc lưu. */
const prepare = async (JSZip, bytes) => {
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error('file Word bị hỏng, không mở được');
  }
  const main = await zip.file('word/document.xml')?.async('string');
  if (!main) {
    throw new Error('không phải file Word (.docx) hợp lệ');
  }
  const parse = text => new DOMParser().parseFromString(text, 'application/xml');
  const styles = await zip.file('word/styles.xml')?.async('string');
  const stops = styleStops(styles && parse(styles));
  for (const file of zip.file(/^word\/(document|header\d*|footer\d*)\.xml$/)) {
    const xml = parse(await file.async('string'));
    if (file.name !== 'word/document.xml') {
      markPageFields(xml);
    }
    markTabStops(xml, stops);
    zip.file(file.name, new XMLSerializer().serializeToString(xml));
  }
  const settings = (await zip.file('word/settings.xml')?.async('string')) ?? '';
  const app = (await zip.file('docProps/app.xml')?.async('string')) ?? '';

  return {
    data: await zip.generateAsync({ type: 'uint8array', compression: 'STORE' }),
    hasBreaks: main.includes('lastRenderedPageBreak'),
    // 720 twip = 1,27 cm, khoảng tab mặc định của Word.
    tabStep: (Number(/<w:defaultTabStop [^>]*w:val="(\d+)"/.exec(settings)?.[1]) || 720) / 15,
    wordPages: Number(/<Pages>(\d+)<\/Pages>/.exec(app)?.[1] ?? 0),
  };
};

/** Mép trên/dưới của từng dòng chữ và ảnh trong `root`: chỗ không được cắt ngang khi chia trang. */
const contentBoxes = root => {
  const doc = root.ownerDocument;
  const boxes = [];
  const add = rect => {
    if (rect.height > 0 && rect.width > 0) {
      boxes.push({ top: rect.top, bottom: rect.bottom });
    }
  };
  const walker = doc.createTreeWalker(root, doc.defaultView.NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  while (walker.nextNode()) {
    if (walker.currentNode.data.trim()) {
      range.selectNodeContents(walker.currentNode);
      [...range.getClientRects()].forEach(add);
    }
  }
  // Dòng bảng cũng không cắt ngang, trừ khi nó cao hơn cả trang (xem cutPositions).
  root.querySelectorAll('img, svg, tr').forEach(element => add(element.getBoundingClientRect()));

  return boxes;
};

const isTag = (element, name) => element.tagName.toLowerCase() === name;

/**
 * Chia một trang do docx-preview dựng thành các trang giấy thật. Trang vừa giấy thì giữ nguyên. Dài quá thì mỗi trang giấy
 * gồm phần khung (đầu/chân trang, là bản sao rỗng ruột đặt ở cuối tài liệu) và một lát nội dung.
 */
const paginate = (section, host, hasBreaks) => {
  if (!section.style.minHeight) {
    Object.assign(section.style, DEFAULT_PAGE);
  }
  const box = section.getBoundingClientRect();
  const height = parseFloat(getComputedStyle(section).minHeight);
  const whole = { section, frame: null, width: box.width, height };
  if (box.height <= height + 1) {
    return [whole];
  }
  const parts = [...section.children].filter(child => !isTag(child, 'header') && !isTag(child, 'footer'));
  const boxes = parts.flatMap(contentBoxes);
  if (boxes.length === 0) {
    return [whole];
  }
  const frame = section.cloneNode(true);
  [...frame.children].filter(child => !isTag(child, 'header') && !isTag(child, 'footer')).forEach(child => child.replaceChildren());
  frame.style.height = `${height}px`;
  host.append(frame);
  const frameTop = frame.getBoundingClientRect().top;
  const footer = [...frame.children].find(child => isTag(child, 'footer'));
  const limit = footer
    ? footer.getBoundingClientRect().top - frameTop
    : height - parseFloat(getComputedStyle(section).paddingBottom);
  const top = parts[0].getBoundingClientRect().top;
  const start = top - box.top;
  const capacity = Math.max(limit - start, height / 4);
  const bottom = Math.max(...boxes.map(item => item.bottom)) + 1; // 1px: viền dưới của bảng
  const total = bottom - top;
  if (total <= capacity || (hasBreaks && total <= capacity * MAX_SHRINK)) {
    return [{ ...whole, frame, slice: { from: start, to: start + total, at: start, scale: Math.min(1, capacity / total) } }];
  }
  const cuts = cutPositions(boxes, top, bottom, capacity - 1);
  // Cắt giữa hai dòng bảng: đường kẻ chung phải có ở cả cuối trang trước lẫn đầu trang sau.
  const rows = new Set(parts.flatMap(part => [...part.querySelectorAll('tr')]).map(row => row.getBoundingClientRect().top));
  const overlap = cut => (rows.has(cut) ? 1 : 0);

  return cuts.slice(0, -1).map((from, index) => {
    // Mỗi trang giấy một khung riêng, vì số trang ở chân trang khác nhau.
    const own = index === 0 ? frame : frame.cloneNode(true);
    host.append(own);

    return { ...whole, frame: own, slice: { from: from - overlap(from) - box.top, to: cuts[index + 1] + overlap(cuts[index + 1]) - box.top, at: start, scale: 1 } };
  });
};

const fillPageNumbers = (root, number, total) => {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (/[\uE001\uE002]/.test(node.data)) {
      node.data = node.data.replaceAll('\uE001', String(number)).replaceAll('\uE002', String(total));
    }
  }
};

/** Cả tài liệu thành một ảnh SVG (vẫn là nét vẽ, phóng to không vỡ). Một ảnh chung để số thứ tự đầu mục chạy liên tục. */
const toImage = async host => {
  const width = Math.ceil(host.scrollWidth);
  const height = Math.ceil(host.scrollHeight);
  const content = new XMLSerializer().serializeToString(host);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<foreignObject width="100%" height="100%">${content}</foreignObject></svg>`;
  const image = new Image(width, height);
  // Phải là data: URL; blob: làm canvas bị khoá, không lấy ra ảnh để in được.
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();

  return image;
};

/**
 * Mở file Word. Trả về { pages: [{ width, height }] (px ở 96 dpi), wordPages, draw(index, canvas, scale), close() }.
 * `wordPages`: số trang Word ghi lại lúc lưu (0 nếu không có), để biết bản dựng có lệch trang không.
 */
export const openWord = async (bytes, ext = '') => {
  const problem = wordProblem(bytes, ext);
  if (problem) {
    throw new Error(problem);
  }
  const frame = await openFrame();
  try {
    const view = frame.contentWindow;
    const { data, hasBreaks, tabStep, wordPages } = await prepare(view.JSZip, bytes);
    const host = view.document.createElement('div');
    host.style.cssText = 'width:max-content;font:16px "Times New Roman",serif;color:#000';
    view.document.body.append(host);
    await view.docx.renderAsync(new view.Uint8Array(data), host, undefined, {
      inWrapper: false,
      experimental: true, // đánh dấu các tab để layoutTabs tìm thấy
      ignoreLastRenderedPageBreak: !hasBreaks,
      useBase64URL: true, // ảnh nằm luôn trong tài liệu, vẽ qua SVG mới thấy
      renderAltChunks: false, // HTML nhúng trong file: không chạy nội dung lạ
    });
    const style = view.document.createElement('style');
    style.textContent = TAB_CSS;
    host.append(style);
    // Chờ ảnh và font xong mới đo.
    await Promise.all([...host.querySelectorAll('img')].map(image => image.decode().catch(() => {})));
    await view.document.fonts.ready;
    layoutTabs(host, tabStep);

    const sections = [...host.children].filter(child => isTag(child, 'section'));
    const layout = sections.flatMap(section => paginate(section, host, hasBreaks));
    if (layout.length === 0) {
      throw new Error('file Word không có nội dung');
    }
    layout.forEach((page, index) => fillPageNumbers(page.frame ?? page.section, index + 1, layout.length));
    const origin = host.getBoundingClientRect();
    const place = element => {
      const rect = element.getBoundingClientRect();

      return { x: rect.left - origin.left, y: rect.top - origin.top };
    };
    const pages = layout.map(page => ({
      width: page.width,
      height: page.height,
      slice: page.slice,
      section: place(page.section),
      frame: page.frame && place(page.frame),
    }));
    let image = await toImage(host);

    return {
      pages,
      wordPages,
      draw: (index, canvas, scale) => {
        const page = pages[index];
        canvas.width = Math.floor(page.width * scale);
        canvas.height = Math.floor(page.height * scale);
        const context = canvas.getContext('2d');
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        /** Vẽ phần `height` px kể từ (x, y) của tài liệu vào vị trí `at` trên trang. */
        const paint = (x, y, at, height, shrink = 1) => {
          context.save();
          context.scale(scale, scale);
          context.translate((page.width * (1 - shrink)) / 2, at);
          context.scale(shrink, shrink);
          context.beginPath();
          context.rect(0, 0, page.width, height);
          context.clip();
          context.drawImage(image, -x, -y);
          context.restore();
        };
        if (!page.frame) {
          paint(page.section.x, page.section.y, 0, page.height);

          return;
        }
        paint(page.frame.x, page.frame.y, 0, page.height);
        const { from, to, at, scale: shrink } = page.slice;
        paint(page.section.x, page.section.y + from, at, to - from, shrink);
      },
      close: () => {
        image = null;
      },
    };
  } finally {
    frame.remove();
  }
};

/** Các trang dạng ảnh JPG để in: { jpg, width, height } (pt), cùng dạng với rasterizePdf. */
export const rasterizeWord = async (bytes, ext) => {
  const word = await openWord(bytes, ext);
  try {
    const result = [];
    const canvas = document.createElement('canvas');
    for (const [index, page] of word.pages.entries()) {
      word.draw(index, canvas, PRINT_DPI / 96);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
      result.push({
        jpg: new Uint8Array(await blob.arrayBuffer()),
        width: page.width * PX_TO_PT,
        height: page.height * PX_TO_PT,
      });
    }

    return result;
  } finally {
    word.close();
  }
};
