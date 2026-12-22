import assert from 'node:assert/strict';
import { telegramSession } from '../public/telegram-session.mjs';

const data = new URLSearchParams({ auth_date: '100', user: '{"id":42,"first_name":"Лёша + Д & Р"}', start_param: 'game_example', hash: 'fixture' }).toString();
const fragment = '#' + new URLSearchParams({ tgWebAppData: data, tgWebAppPlatform: 'ios' });
assert.deepEqual(telegramSession(undefined, fragment), { initData: data, startParam: 'game_example', isDemo: false });
assert.equal(telegramSession({ platform: 'unknown' }, '#map').isDemo, true);
assert.equal(telegramSession({ platform: 'ios', initDataUnsafe: { user: { id: 1 } } }).initData, '');
assert.equal(telegramSession(undefined, '', {}).isDemo, false);
assert.equal(telegramSession(undefined, '#tgWebAppVersion=9.0').isDemo, false);
assert.equal(telegramSession(undefined, '#tgWebAppStartParam=free_example').startParam, 'free_example');
assert.equal(telegramSession({ initData: data }, '#tgWebAppData=another').initData, data);
const duplicate = telegramSession(undefined, fragment + '&tgWebAppData=another');
assert.equal(duplicate.isDemo, false);
assert.equal(duplicate.initData, '');
console.log('Telegram launch, delayed bridge, signed data and duplicate parameters passed');
