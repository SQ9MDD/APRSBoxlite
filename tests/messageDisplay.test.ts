import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import type { AprsMessage } from '../src/types.ts';

registerHooks({ resolve(specifier, context, next) {
  return next(['../messageGroups', '../aprsMessageControl', '../components/escapeHtml'].includes(specifier) ? `${specifier}.ts` : specifier, context);
} });
const { isVisibleInConversation, renderMessageHistory, renderMessagesView } = await import('../src/views/MessagesView.ts');

test('hides received control messages without hiding ordinary replies', () => {
  const message: AprsMessage = { id: '1', sender: 'SQ5WPR-9', recipient: 'SQ9MDD-15', text: 'ack00', direction: 'rx', status: 'received', path: '', interfaceId: 'VHF', attempts: 0, createdAt: new Date().toISOString() };
  const result = renderMessageHistory([message, { ...message, id: '2', text: 'AA:automatycza odp' }], 'SQ5WPR-9');
  assert.doesNotMatch(result, /ack00/);
  assert.match(result, /AA:automatycza odp/);
});

test('only visible messages in the active conversation trigger its update', () => {
  const message: AprsMessage = { id: '1', sender: 'SP5ABC', recipient: 'SQ9MDD-15', text: 'Hello', direction: 'rx', status: 'received', path: '', interfaceId: 'VHF', attempts: 0, createdAt: new Date().toISOString() };
  assert.equal(isVisibleInConversation(message, 'SP5ABC'), true);
  assert.equal(isVisibleInConversation(message, 'SP5XYZ'), false);
  assert.equal(isVisibleInConversation({ ...message, text: 'ack00' }, 'SP5ABC'), false);
});

test('keeps the chosen interface selected while disconnected', () => {
  const interfaces = [
    { id: 'ble', name: 'BT', type: 'kiss-ble' as const, enabled: true, txBlocked: false, hostPort: '', serialDevice: '', baudRate: '', reconnectTimeout: '' },
    { id: 'tcp', name: 'VHF', type: 'kiss-tcp' as const, enabled: true, txBlocked: false, hostPort: '', serialDevice: '', baudRate: '', reconnectTimeout: '' },
  ];
  const html = renderMessagesView([], 'SP5ABC', interfaces, { ble: 'disconnected', tcp: 'connected' }, 'ble').html;
  assert.match(html, /value="ble" selected disabled/);
  assert.doesNotMatch(html, /value="tcp" selected/);
});

test('renders the path for the active conversation safely', () => {
  const html = renderMessagesView([], 'SP5ABC', [], {}, '', 'WIDE1-1,WIDE2-1').html;
  assert.match(html, /name="path" value="WIDE1-1,WIDE2-1"/);
  const escaped = renderMessagesView([], 'SP5ABC', [], {}, '', '" onfocus="bad').html;
  assert.match(escaped, /value="&quot; onfocus=&quot;bad"/);
});

test('shows a delete button for each conversation', () => {
  const html = renderMessagesView([], 'SP5ABC', [], {}).html;
  assert.match(html, /data-delete-conversation="SP5ABC"/);
  assert.match(html, /aria-label="Delete conversation SP5ABC"/);
});

test('renders conversation selection and enables bulk deletion only when selected', () => {
  const empty = renderMessagesView([], undefined, [], {}).html;
  assert.match(empty, /data-select-all-conversations\s+disabled/);
  assert.match(empty, /data-delete-selected-conversations disabled/);
  const selected = renderMessagesView([], 'SP5ABC', [], {}, '', '', undefined, new Set(['SP5ABC'])).html;
  assert.match(selected, /data-select-conversation="SP5ABC"[^>]*checked/);
  assert.match(selected, /data-select-all-conversations checked/);
  assert.doesNotMatch(selected, /data-delete-selected-conversations disabled/);
});

test('renders separate RF and APRS-IS group settings and groups messages by addressee', () => {
  const message: AprsMessage = { id: 'group', sender: 'SP5ABC', recipient: 'LOCALTEST', text: 'Hello', direction: 'rx', group: true, status: 'received', path: '', interfaceId: 'radio', attempts: 0, createdAt: new Date().toISOString() };
  const html = renderMessagesView([message], 'LOCALTEST', [], {}, '', '', { rf: ['LOCALTEST'], aprsIs: ['CQ', 'NET'] }).html;
  assert.match(html, /name="rf" value="LOCALTEST"/);
  assert.match(html, /name="aprsIs" value="CQ, NET"/);
  assert.match(html, /data-message-conversation="LOCALTEST"/);
  assert.equal(isVisibleInConversation(message, 'LOCALTEST'), true);
});

test('offers automatic sending to all connected interfaces', () => {
  const html = renderMessagesView([], 'SP5ABC', [], {}).html;
  assert.match(html, /<option value="" selected>Automatic \(all connected TX interfaces\)<\/option>/);
  assert.doesNotMatch(html, /<select name="interfaceId" required>/);
});
