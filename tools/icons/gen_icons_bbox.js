
const fs = require('fs');
const { Resvg } = require('@resvg/resvg-js');
const { PNG } = require('pngjs');

const SRC = process.argv[2];
const OUT = process.argv[3];
const raw = fs.readFileSync(SRC, 'utf8');
const body = raw.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const paths = [...body.matchAll(/<path fill="([^"]+)" d="[^"]*"\/>/g)];
const isDark = (hex) => {
  const m = hex.replace('#','');
  if (m.length !== 6) return false;
  const [r,g,b] = [0,2,4].map(i => parseInt(m.slice(i,i+2),16));
  return Math.max(r,g,b) < 0x60;
};
const darkCount = paths.filter(p => isDark(p[1])).length;
const darkBody = paths.filter(p => isDark(p[1])).map(p => p[0]).join('');
fs.writeFileSync(OUT + '/dark.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="1254" height="1254" viewBox="0 0 1254 1254"><g fill="#000000">${darkBody}</g></svg>`);
console.log('total paths', paths.length, 'dark paths', darkCount);

// bbox of dark glyph
const png = PNG.sync.read(new Resvg(fs.readFileSync(OUT + '/dark.svg'), { fitTo: { mode: 'width', value: 1254 } }).render().asPng());
let x0=1e9,y0=1e9,x1=-1,y1=-1;
for (let y=0;y<png.height;y++) for (let x=0;x<png.width;x++) {
  if (png.data[(y*png.width+x)*4+3] > 20) { if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; }
}
console.log('dark bbox', x0, y0, x1, y1, 'size', x1-x0, y1-y0);
fs.writeFileSync(OUT + '/bbox.json', JSON.stringify({x0,y0,x1,y1}));
