// Point Verification: writes js/brand.js from assets/rsgis_logo.png and assets/rsgis_icon.png. AGPL-3.0-or-later
// Run it from the repository folder after either image changes:  node tools/make_brand.js
// It needs Node.js only, no packages. tests/e2e_compare.js fails when js/brand.js and the two images differ.
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const png = (name) => {
  const buf = fs.readFileSync(path.join(ROOT, 'assets', name));
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error(name + ' is not a PNG file');
  return { uri: 'data:image/png;base64,' + buf.toString('base64'), w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
};
const logo = png('rsgis_logo.png'), icon = png('rsgis_icon.png');
const out = [
  '/* Point Verification: the logo and the mark of the research group as data URIs, so the report can carry them when the page is opened from disk. AGPL-3.0-or-later',
  '   Made by tools/make_brand.js from assets/rsgis_logo.png and assets/rsgis_icon.png (tests/e2e_compare.js checks that they still match). Do not edit by hand. */',
  '(function () {',
  "  'use strict';",
  '  const PV = (window.PV = window.PV || {});',
  '  PV.brand = {',
  "    group: 'Remote Sensing & GIS research group, University of the Aegean',",
  "    logoAlt: 'Remote Sensing and GIS research group, Department of Geography, University of the Aegean',",
  '    logoRatio: ' + logo.w + ' / ' + logo.h + ',',
  "    logo: '" + logo.uri + "',",
  "    icon: '" + icon.uri + "'",
  '  };',
  '})();',
  ''
].join('\n');
fs.writeFileSync(path.join(ROOT, 'js', 'brand.js'), out);
console.log('js/brand.js written: logo ' + logo.w + ' x ' + logo.h + ' px, icon ' + icon.w + ' x ' + icon.h + ' px, ' + out.length + ' characters');
