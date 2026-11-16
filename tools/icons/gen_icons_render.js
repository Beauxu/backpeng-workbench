
const fs = require('fs');
const { Resvg } = require('@resvg/resvg-js');
const SRC = process.argv[2], OUT = process.argv[3];
const raw = fs.readFileSync(SRC, 'utf8');
const body = raw.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');

// full app icon: artwork scaled to 824 centered on 1024 canvas
const inner = `<g transform="translate(100,100) scale(${824/1254})">${body}</g>`;
const appSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${inner}</svg>`;
fs.writeFileSync(OUT + '/appicon.svg', appSvg);

for (const size of [16,32,64,128,256,512,1024]) {
  const r = new Resvg(appSvg, { fitTo: { mode: 'width', value: size }, background: 'rgba(0,0,0,0)' });
  fs.writeFileSync(`${OUT}/app_${size}.png`, r.render().asPng());
}
console.log('app icons done');

// menubar template: dark glyph bbox + padding, monochrome
const b = JSON.parse(fs.readFileSync(OUT + '/bbox.json', 'utf8'));
const w = b.x1-b.x0+1, h = b.y1-b.y0+1;
const pad = 0.10;
const vw = w*(1+pad*2), vh = h*(1+pad*2);
const side = Math.max(vw, vh);
const cx = b.x0 + w/2, cy = b.y0 + h/2;
const vb = `${cx-side/2} ${cy-side/2} ${side} ${side}`;
const menuSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="${vb}">${fs.readFileSync(OUT+'/dark.svg','utf8').replace(/^<svg[^>]*>/,'').replace(/<\/svg>\s*$/,'')}</svg>`;
fs.writeFileSync(OUT + '/menubar.svg', menuSvg);
for (const size of [32,64]) {
  const r = new Resvg(menuSvg, { fitTo: { mode: 'width', value: size }, background: 'rgba(0,0,0,0)' });
  fs.writeFileSync(`${OUT}/MenuBar${size===64?'@2x':''}.png`, r.render().asPng());
}
console.log('menubar done');
