const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const crypto=require('node:crypto');const path=require('node:path');
const expected={
 'net.rs':'6389b191604ad326811f06710e45f82514fecb65873e682cd629fac7f5c18f3b',
 'dns.rs':'6fd9f9d56d95b1b7253a4206bf79484254f9caffe70fb5a4155805c9ae1cacb3',
 'util.rs':'f60bcfd4b9b91f0f24f4457d8c0bb36df0ad56eabca87682f21f8adc958e88ed'
};
test('reference source files are byte-for-byte unchanged',()=>{for (const [file,hash] of Object.entries(expected)) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,'../router-helper/src',file))).digest('hex'),hash,file)});
