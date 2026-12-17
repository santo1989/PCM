// The table filter is a classic script (no exports): load it without a DOM and test its matcher. Made-up values.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const box = {};
vm.runInNewContext(fs.readFileSync(new URL('../public/js/table-filter.js', import.meta.url), 'utf8'), { globalThis: box });
const { matches, toNumber } = box.PCMTableFilter;

test('words must all appear, any case', () => {
    assert.ok(matches('CITY BANK Transfer', 'city bank'));
    assert.ok(matches('City Bank', '  '));
    assert.ok(!matches('City Bank', 'city cash'));
    assert.ok(matches('Tk 1,500', '1,500'));
});

test('number comparisons read the cell amount', () => {
    assert.equal(toNumber('Tk -1,500.50'), -1500.5);
    assert.equal(toNumber('none'), null);
    assert.ok(matches('Tk 6,000', '>5000'));
    assert.ok(!matches('Tk 6,000', '<5000'));
    assert.ok(matches('Tk 100', '<=100') && matches('100', '>=100') && matches('Tk 0.00', '=0'));
    assert.ok(!matches('—', '>1'), 'no number never passes a comparison');
    assert.ok(matches('a > b', 'a > b'), 'a ">" inside words is plain text');
});

test('both apps ship the same copy', () => {
    const a = fs.readFileSync(new URL('../public/js/table-filter.js', import.meta.url), 'utf8');
    const b = fs.readFileSync(new URL('../../public/js/table-filter.js', import.meta.url), 'utf8');
    assert.equal(a, b);
});
