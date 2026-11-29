// Draws a flat card with a title and lines of text onto a canvas, for use as a Three.js texture.
// The look matches the page: white card, thin grey border, rounded corners, and a small
// "Broken" or "Fixed" badge in the corner when the card shows a problem.
import * as THREE from 'three';

export var SANS = '"Geist", "Inter", ui-sans-serif, system-ui, -apple-system, sans-serif';
export var MONO = '"Geist Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace';

export function makePanelTexture(title, lines, opts) {
  opts = opts || {};
  var w = opts.width || 512;
  var h = opts.height || 384;
  var c = document.createElement('canvas');
  c.width = w * 2; c.height = h * 2;
  var g = c.getContext('2d');
  g.scale(2, 2);
  drawPanel(g, w, h, title, lines, opts);
  var tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function drawPanel(g, w, h, title, lines, opts) {
  g.clearRect(0, 0, w, h);

  // The card itself.
  g.fillStyle = '#ffffff';
  roundRect(g, 1, 1, w - 2, h - 2, 18); g.fill();
  g.lineWidth = 2;
  g.strokeStyle = '#e4e4e7';
  roundRect(g, 1, 1, w - 2, h - 2, 18); g.stroke();

  // Badge in the top right corner: red "Broken" or green "Fixed". Measured first, so the title can make room.
  g.textBaseline = 'alphabetic';
  var bw = 0;
  if (opts.status) {
    var broken = opts.status === 'broken';
    var label = broken ? 'Broken' : 'Fixed';
    g.font = '600 17px ' + SANS;
    bw = g.measureText(label).width + 26;
    g.fillStyle = broken ? '#fef2f2' : '#f0fdf4';
    roundRect(g, w - 28 - bw, 28, bw, 32, 8); g.fill();
    g.lineWidth = 1.5;
    g.strokeStyle = broken ? '#fecaca' : '#bbf7d0';
    roundRect(g, w - 28 - bw, 28, bw, 32, 8); g.stroke();
    g.fillStyle = broken ? '#b91c1c' : '#15803d';
    g.fillText(label, w - 28 - bw + 13, 50);
  }

  // Title. If it would run into the badge, step the font size down until it fits.
  var room = w - 56 - (bw ? bw + 14 : 0);
  var size = 26;
  g.font = '600 ' + size + 'px ' + SANS;
  while (g.measureText(title).width > room && size > 18) {
    size--;
    g.font = '600 ' + size + 'px ' + SANS;
  }
  g.fillStyle = '#18181b';
  g.fillText(title, 28, 52);

  // A thin line under the title.
  g.fillStyle = '#e4e4e7';
  g.fillRect(28, 78, w - 56, 1.5);

  // The lines of text.
  var y = 120;
  for (var i = 0; i < lines.length; i++) {
    var ln = lines[i];
    var size = ln.size || 22;
    g.fillStyle = ln.color || '#18181b';
    g.font = (ln.bold ? '600 ' : '400 ') + size + 'px ' + (ln.mono ? MONO : SANS);
    g.fillText(ln.text, 28 + (ln.indent || 0) * 24, y);
    y += size + 16;
  }
}

export function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
