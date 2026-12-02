import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import type { TrafficMonitorFrame } from '../src/views/TrafficMonitorView.ts';

registerHooks({ resolve(specifier, context, next) {
  return next(specifier === '../trafficLog' ? `${specifier}.ts` : specifier, context);
} });
const { filterTrafficFrames, renderTrafficEntries, renderTrafficFilter } = await import('../src/views/TrafficMonitorView.ts');

const frames: TrafficMonitorFrame[] = [
  { id: '1', receivedAt: '2026-11-22T12:00:00Z', interfaceId: 'vhf', interfaceName: 'VHF', source: 'kiss', direction: 'rx', packet: 'SQ9MDD-15>APBOX1:>Position' },
  { id: '2', receivedAt: '2026-11-22T12:00:01Z', interfaceId: 'uhf', interfaceName: 'UHF', source: 'kiss', direction: 'tx', packet: 'SP8ABC>APRS::SQ9MDD-15:hello' },
];

test('filters the interface, direction and frame with case-insensitive literal matching', () => {
  assert.deepEqual(filterTrafficFrames(frames, '  vhf  ').map((frame) => frame.id), ['1']);
  assert.deepEqual(filterTrafficFrames(frames, ' TX ').map((frame) => frame.id), ['2']);
  assert.deepEqual(filterTrafficFrames(frames, 'apbox1').map((frame) => frame.id), ['1']);
  assert.equal(filterTrafficFrames(frames, '.*').length, 0);
  assert.equal(filterTrafficFrames(frames, '   ').length, 2);
  assert.match(renderTrafficEntries(frames, 'not found'), /No matching frames/);
  assert.equal(frames.length, 2);
});

test('marks the frame source independently of category and direction', () => {
  const html = renderTrafficEntries([
    { ...frames[0], category: 'own-beacon' },
    { ...frames[1], source: 'aprs-is', category: 'own-message' },
  ], '');
  assert.match(html, /traffic-entry traffic-source-kiss traffic-own-beacon-rx/);
  assert.match(html, /traffic-entry traffic-source-aprs-is traffic-own-message-tx/);
});

test('hides APRS-IS in the monitor and combines it with the text filter', () => {
  const traffic: TrafficMonitorFrame[] = [frames[0], { ...frames[1], source: 'aprs-is', packet: 'SQ9MDD>APRS:hello' }];
  assert.equal(filterTrafficFrames(traffic, 'SQ9MDD', true).length, 1);
  assert.equal(filterTrafficFrames(traffic, 'hello', true).length, 0);
  assert.equal(filterTrafficFrames(traffic, '', false).length, 2);
  assert.doesNotMatch(renderTrafficEntries(traffic, '', true), /traffic-source-aprs-is/);
  assert.match(renderTrafficFilter(traffic, '', true), /aria-pressed="true">Show APRS-IS traffic/);
  assert.match(renderTrafficFilter(traffic, '', true), /1 entries/);
});

test('marks used digipeater paths without treating stars in payloads as relays', () => {
  const traffic = [
    { ...frames[0], packet: 'SR5TM-1>APNV01,WIDE2-1:!position' },
    { ...frames[0], packet: 'SR5TM-1>APNV01,SQ5AAG-2*,WIDE2*:!position' },
    { ...frames[0], packet: 'SR5TM-1>APNV01,WIDE2-1:>hello*' },
    { ...frames[0], packet: 'SR5TM-1>APNV01,WIDE2*:!position', source: 'aprs-is' as const },
  ];
  const entries = renderTrafficEntries(traffic, '').split('<article').slice(1);
  assert.doesNotMatch(entries[0], /traffic-digipeated/);
  assert.match(entries[1], /traffic-digipeated/);
  assert.doesNotMatch(entries[2], /traffic-digipeated/);
  assert.match(entries[3], /traffic-digipeated/);
});
