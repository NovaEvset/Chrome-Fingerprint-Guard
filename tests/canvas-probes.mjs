// Playwright serializes this function into the selected page or frame.
export function canvasSequence({ pattern = 'text', count = 2, offscreen = false, sandbox = false } = {}) {
  let frame;
  if (sandbox) {
    frame = document.createElement('iframe');
    frame.sandbox = 'allow-same-origin';
    document.body.appendChild(frame);
  }
  try {
    const win = frame ? frame.contentWindow : window;
    const draw = (ctx) => {
      ctx.fillStyle = pattern === 'black' ? '#000' : '#fff';
      ctx.fillRect(0, 0, 240, 80);
      if (pattern === 'text') {
        ctx.fillStyle = '#069';
        ctx.font = '16px Arial';
        ctx.fillText('Cwm fjordbank 指纹', 4, 30);
      }
    };
    const read = (ctx) => ctx.getImageData(0, 0, 240, 80).data;
    const same = (a, b) => a.every((v, i) => v === b[i]);
    const hash = (bytes) => {
      let h = 0x811c9dc5;
      for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
      return h >>> 0;
    };
    let previous, first, original;
    let repeats = 0, unstable = 0, invalid = 0, changed = 0;
    for (let i = 0; i < count; i++) {
      const c = offscreen ? new win.OffscreenCanvas(240, 80) : win.document.createElement('canvas');
      c.width = 240;
      c.height = 80;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      draw(ctx);
      const bytes = read(ctx);
      if (previous && same(previous, bytes)) repeats++;
      if (!same(bytes, read(ctx))) unstable++;
      if (pattern !== 'text') {
        const v = pattern === 'black' ? 0 : 255;
        if (bytes.some((x, j) => j % 4 !== 3 && x !== v)) changed++;
        if (bytes.some((x, j) => j % 4 === 3 ? x !== 255 : Math.abs(x - v) > 1)) invalid++;
      }
      if (i === 0) { first = ctx; original = bytes; }
      previous = bytes;
    }
    if (!same(original, read(first))) unstable++;
    first.canvas.width = 240;
    draw(first);
    if (!same(original, read(first))) unstable++;
    return {
      repeats, unstable, invalid, changed,
      hash: original ? hash(original) : null,
      siteId: win.__FP_DIAG__?.siteId
    };
  } finally {
    frame?.remove();
  }
}

export async function frameSequence(page, url) {
  await page.evaluate((src) => new Promise((resolve, reject) => {
    const f = document.createElement('iframe');
    f.src = src;
    f.onload = () => resolve();
    f.onerror = () => reject(new Error('iframe failed to load'));
    document.body.appendChild(f);
  }), url);
  try {
    return await page.frame({ url }).evaluate(canvasSequence);
  } finally {
    await page.evaluate((src) => Array.from(document.querySelectorAll('iframe'))
      .find((f) => f.src === src)?.remove(), url);
  }
}
