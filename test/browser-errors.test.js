const {test}=require('node:test');const assert=require('node:assert/strict');const {describeLoadError}=require('../browser-errors');
test('closed connections do not claim a specific cause',()=>{const s=describeLoadError(-100,'ERR_CONNECTION_CLOSED');assert.match(s,/ERR_CONNECTION_CLOSED/);assert.match(s,/ممکن/);assert.doesNotMatch(s,/10061/)});
test('unknown errors stay understandable',()=>assert.match(describeLoadError(-999,'ERR_UNKNOWN'),/ERR_UNKNOWN/));
