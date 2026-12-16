const {test}=require('node:test'),assert=require('node:assert/strict');const {realm,entries,write}=require('../src/gameplay/appearance.cjs');const {Writer}=require('../src/network/codec.cjs');
test('realm badge follows all seven original client thresholds and retains other look slots',()=>{for(const [n,expected] of [[0,0],[99,0],[100,1],[250,2],[450,3],[700,4],[1000,5],[1400,6],[1900,7],[6200,7]]){let r={known:{1:{level:n}},look:[{kind:6,avatar:123},{kind:52,avatar:1}]};assert.equal(realm(r),expected);assert.equal(entries(r).find(e=>e.kind===6).avatar,123);assert.equal(entries(r).filter(e=>e.kind===52).length,expected?1:0);let w=new Writer();write(w,r);assert.equal(w.bytes()[0],expected?2:1);if(expected){assert.equal(w.bytes()[6],52);assert.equal(w.bytes().readInt32BE(7),expected)}}});
test('full dragon meridians with protection carry a persistent effect look; incomplete ones do not',()=>{let r={meridian:{tier:1,hoThe:true,process:Array.from({length:8},(_,i)=>(i+1)*100+1)}};assert.deepEqual(entries(r),[{kind:6,avatar:2882}]);r.meridian.process[0]=102;assert.equal(entries(r).some(e=>e.kind===6),false);r.meridian.process[0]=101;r.meridian.hoThe=false;assert.equal(entries(r).some(e=>e.kind===6),false)});
// Hoa Sơn: the client spots a sword carrier by avatar 10131/10133/10135/10137 in look kind 1
// (chunk-IHQ6HGSG `_` = 1, read by main.js's `wC` check).
test('a Hoa Sơn sword carrier shows it in look kind 1, and drops it cleanly',()=>{
  const swords=require('../data/huashan.json').swords;
  const base={id:1,known:{},level:60};
  assert.deepEqual(entries({...base}).filter(e=>e.kind===1),[]);
  for(const s of swords)
    assert.deepEqual(entries({...base,huashan:{sword:s.type}}).filter(e=>e.kind===1),[{kind:1,avatar:s.look}],s.name);
  // Putting a sword down must not leave the avatar behind.
  const r={...base,huashan:{sword:2}};
  entries(r);r.huashan.sword=0;
  assert.deepEqual(entries(r).filter(e=>e.kind===1),[]);
  // And it survives the wire writer alongside another look slot.
  const carrier={...base,look:[{kind:6,avatar:2882}],huashan:{sword:1}};
  const w=new Writer();write(w,carrier);
  assert.equal(w.bytes()[0],2);
});

test('gear with no original model borrows a real same-position model (local starter and VIP pieces)', () => {
  const { borrowedModel, gearLooks } = require('../src/gameplay/appearance.cjs');
  const defs = new Map(require('../src/gameplay/inventory.cjs').itemDefinitions.map(d => [d.id, d]));
  const real = new Set([...defs.values()].filter(d => d.model > 0 && !/\((local|VIP)\)/.test(d.name)).map(d => d.model));
  for (const party of [1, 2, 3, 4]) for (const id of [900101, 2011, 101999, 900102, 103999]) {
    const m = borrowedModel(defs.get(id), { party });
    assert.ok(real.has(m), `${id} party ${party} -> ${m}`);
  }
  // Starter sword takes the sect's level-1 weapon; the VIP sword the sect's top weapon.
  assert.equal(borrowedModel(defs.get(900101), { party: 2 }), defs.get(101121).model);
  assert.notEqual(borrowedModel(defs.get(101999), { party: 2 }), defs.get(101121).model);
  const looks = gearLooks({ party: 1, inventory: { slots: [{ slot: 1, id: 900101 }, { slot: 3, id: 900102 }] } });
  assert.deepEqual(looks.map(e => e.kind).sort(), [1, 8]);
  assert.equal(borrowedModel(defs.get(900001) || { kind: 1, position: 0 }, { party: 1 }), 0, 'non-gear never borrows');
});
