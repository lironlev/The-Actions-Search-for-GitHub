// Runs the extension in a real Firefox against a stand-in for github.com.
// Env: FIREFOX, GECKODRIVER, CERT, KEY (self-signed cert for github.com), SHOTS (optional folder).
const https = require('node:https');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const path = require('node:path');

const TOTAL = 45, PER = 10;
const all = Array.from({ length: TOTAL }, (_, i) => ({ name: i === 37 ? 'Deploy to Production' : `Workflow ${i + 1}`, file: i === 37 ? 'deploy-prod.yml' : `wf-${i + 1}.yml` }));
let failPages = false;
const requests = [];
const row = (repo, w) => `<li class="ActionListItem"><a href="/${repo}/actions/workflows/${w.file}" class="ActionListContent"><span class="ActionListItem-label ActionListItem-label--truncate">\n  ${w.name}\n</span></a></li>`;
const pageOf = (n) => all.slice((n - 1) * PER, n * PER);
// 230 runs, newest first, 25 a page. Run 130 is on page 5, beyond the first 100.
const RUNS = Array.from({ length: 230 }, (_, i) => ({
  id: String(9000 - i), number: 230 - i, workflow: all[i % 2],
  title: i === 130 ? 'Fix the flaky login test' : i === 60 ? 'Bump login library' : `Commit ${i}`,
  branch: i === 40 ? 'feature/checkout' : 'main', actor: i === 41 ? 'octocat' : 'hubot', failed: i === 60,
}));
const runPage = (file, n) => { const list = RUNS.filter((r) => !file || r.workflow.file === file); return { list: list.slice((n - 1) * 25, n * 25), pages: Math.ceil(list.length / 25), total: list.length }; };
const sidebar = (repo, more) => `<div class="side"><nav-list><nav><ul>${pageOf(1).map((w) => row(repo, w)).join('')}</ul>${more}</nav></nav-list></div>`;
// The older page, from public captures: list in the HTML.
const older = (repo, file, n) => {
  const { list, pages } = runPage(file, n);
  return sidebar(repo, `<div src="/${repo}/actions/workflows_partial?lab=false&amp;query=" data-target="nav-list-group.showMoreItem" data-current-page="1" data-total-pages="${Math.ceil(TOTAL / PER)}" class="ActionListItem"><button>Show more workflows...</button></div>`) +
    list.map((r) => `<div class="Box-row"><a href="/${repo}/actions/runs/${r.id}" aria-label="${r.failed ? 'failed' : 'completed successfully'}:  Run ${r.number} of ${r.workflow.name}. ${r.title}"><span class="markdown-title">${r.title}</span></a> by <a data-hovercard-type="user" href="/${r.actor}">${r.actor}</a> <a class="branch-name" title="${r.branch}" href="#">${r.branch}</a><relative-time datetime="2026-12-01T10:00:00Z"></relative-time></div>`).join('') +
    `<div class="pagination">${Array.from({ length: pages }, (_, i) => `<a href="/${repo}/actions?page=${i + 1}">${i + 1}</a>`).join('')}</div>`;
};
// The newer page, from public captures: list in embedded JSON.
const newer = (repo, file, n) => {
  const { list, pages, total } = runPage(file, n);
  const payload = {
    [file ? 'workflowRunsRoute' : 'allWorkflowRunsRoute']: { totalPages: pages, totalCount: total, workflowRuns: list.map((r) => ({
      runNumber: r.number, id: r.id, title: r.title, workflowName: r.workflow.name, workflowFilePath: `.github/workflows/${r.workflow.file}`,
      state: { status: 'WORKFLOW_RUN_STATUS_COMPLETED', conclusion: `WORKFLOW_RUN_CONCLUSION_${r.failed ? 'FAILURE' : 'SUCCESS'}` },
      createdAt: { timestamp: '2026-12-01T10:00:00Z' }, branch: { name: `refs/heads/${r.branch}`, title: r.branch }, description: { primaryText: 'Commit', actorName: r.actor },
    })) },
    workflowsLayoutRoute: { workflows: pageOf(1).map((w, i) => ({ id: i, name: w.name, path: `.github/workflows/${w.file}` })), totalCount: TOTAL },
  };
  return `<react-app><script type="application/json" data-target="react-app.embeddedData">${JSON.stringify({ payload })}</script>${sidebar(repo, '<button>Show more</button>')}</react-app>`;
};
const actions = (repo, file, n = 1) => (repo === 'o/new' ? newer : older)(repo, file, n);

const server = https.createServer({ cert: fs.readFileSync(process.env.CERT), key: fs.readFileSync(process.env.KEY) }, (req, res) => {
  const url = new URL(req.url, 'https://github.com');
  const signedIn = /same_site=1/.test(req.headers.cookie ?? '');
  requests.push({ path: url.pathname + url.search, signedIn });
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.setHeader('set-cookie', 'same_site=1; Path=/; Secure; HttpOnly; SameSite=Strict');
  res.setHeader('content-security-policy', "default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'none'");
  const partial = /^\/([^/]+\/[^/]+)\/actions\/workflows_partial$/.exec(url.pathname);
  if (partial) {
    if (failPages) { res.statusCode = 500; return res.end(); }
    if (!signedIn) return res.end('<form action="/session">Sign in</form>');
    return res.end(pageOf(Number(url.searchParams.get('page'))).map((w) => row(partial[1], w)).join(''));
  }
  const [, repo, file] = /^\/([^/]+\/[^/]+)\/actions(?:\/workflows\/(.+))?/.exec(url.pathname) ?? [];
  if (failPages && url.searchParams.has('page')) { res.statusCode = 500; return res.end(); }
  res.end(`<!doctype html><title>${url.pathname}</title><style>body{font-family:sans-serif}nav-list{display:block;width:296px}@media(max-width:767px){.side{display:none}}a{color:inherit}</style><main>${repo ? actions(repo, file, Number(url.searchParams.get('page')) || 1) : 'Code'}</main>`);
});

(async () => {
  await new Promise((r) => server.listen(8443, '127.0.0.1', r));
  const gecko = spawn(process.env.GECKODRIVER, ['--port', '4455', '--binary', process.env.FIREFOX], { stdio: 'ignore' });
  const call = async (method, p, body) => {
    const r = await fetch(`http://127.0.0.1:4455${p}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    const { value } = await r.json();
    if (value?.error) throw new Error(`${value.error}: ${value.message}`);
    return value;
  };
  let sid;
  try {
    for (let i = 0; ; i++) { try { await call('GET', '/status'); break; } catch (e) { if (i > 50) throw e; await new Promise((r) => setTimeout(r, 100)); } }
    const s = await call('POST', '/session', { capabilities: { alwaysMatch: { acceptInsecureCerts: true, 'moz:firefoxOptions': { args: ['-headless'], prefs: {
      'network.dns.forceResolve': '127.0.0.1', 'network.socket.forcePort': '443=8443', 'network.stricttransportsecurity.preloadlist': false, 'network.proxy.type': 0,
    } } } } });
    sid = `/session/${s.sessionId}`;
    console.log('Firefox', s.capabilities.browserVersion);
    await call('POST', `${sid}/moz/addon/install`, { path: path.resolve(process.env.ADDON ?? 'extension'), temporary: true });
    const go = (u) => call('POST', `${sid}/url`, { url: `https://github.com${u}` });
    const js = (script) => call('POST', `${sid}/execute/sync`, { script, args: [] });
    const until = async (script, want, what) => {
      let got;
      for (let i = 0; i < 50; i++) { got = await js(`return ${script}`); if (JSON.stringify(got) === JSON.stringify(want)) return console.log('ok -', what); await new Promise((r) => setTimeout(r, 100)); }
      assert.deepEqual(got, want, what);
    };
    const boxes = `document.querySelectorAll('#actions-search-root input').length`;
    const group = (g) => `[...document.querySelectorAll('[role=group][aria-label=${g}] [role=option] span')].map(e => e.textContent)`;
    const flows = group('Workflows'), runs = group('Runs');
    const notes = `[...document.querySelectorAll('[role=group][aria-label=Runs] small')].map(e => e.textContent.replace(/ · [^·]*$/, ''))`;
    const status = `document.querySelector('.actions-search-status').textContent`;
    const find = async (value) => Object.values(await call('POST', `${sid}/element`, { using: 'css selector', value }))[0];
    const type = async (text) => call('POST', `${sid}/element/${await find('#actions-search-root input')}/value`, { text });
    const search = async (text) => { await type('\uE00C'); await type(text); };
    const shot = async (n) => process.env.SHOTS && fs.writeFileSync(path.join(process.env.SHOTS, n), Buffer.from(await call('GET', `${sid}/screenshot`), 'base64'));
    const swap = (p, html) => js(`history.pushState({}, '', ${JSON.stringify(p)}); document.querySelector('main').innerHTML = ${JSON.stringify(html)}`);

    await go('/o/r');
    await until(boxes, 0, 'no box outside Actions');

    for (const repo of ['o/old', 'o/new']) {
      console.log(`# ${repo === 'o/new' ? 'newer' : 'older'} page`);
      requests.length = 0;
      await go(`/${repo}/actions`);
      await until(boxes, 1, 'one box');
      assert(!requests.some((r) => /page=|partial/.test(r.path)), 'nothing fetched before use');
      await type('prod deploy');
      await until(flows, ['Deploy to Production'], 'finds a workflow hidden behind "Show more"');
      await until(status, '1 of 45 workflows, 0 of the latest 100 runs', 'loaded every workflow and 100 runs');
      assert(requests.every((r) => r.signedIn)); console.log('ok - used the browser login');
      await search('login');
      await until(runs, ['Bump login library'], 'finds a run by title');
      await until(notes, ['failed · Workflow 1 · #170 · main · hubot'], 'shows its details');
      await shot(`${repo.slice(2)}.png`);
      const before = requests.length;
      await call('POST', `${sid}/element/${await find('#actions-search-root button')}/click`, {});
      await until(runs, ['Bump login library', 'Fix the flaky login test'], 'older runs button finds an older run, newest first');
      assert.equal(requests.length - before, 4); console.log('ok - asked only for the 4 new pages');
      await search('checkout'); await until(runs, ['Commit 40'], 'finds a run by branch');
      await search('octocat'); await until(runs, ['Commit 41'], 'finds a run by person');
      await search('failed bump'); await until(runs, ['Bump login library'], 'finds a run by result');
      await type('\uE007'); await until('location.pathname', `/${repo}/actions/runs/8940`, 'Enter opens the run');
      await go(`/${repo}/actions/workflows/wf-2.yml`); await until(boxes, 1, 'box on a workflow page');
      await type('login'); await until(status, '0 of 45 workflows, 0 of the latest 100 runs of this workflow', 'searches only that workflow\'s runs there');
    }

    const rect = (width) => call('POST', `${sid}/window/rect`, { width, height: 800 });
    const spot = `document.querySelector('#actions-search-root')?.parentElement.tagName`;
    const visible = `document.querySelector('#actions-search-root input').getClientRects().length`;
    await rect(500);
    for (const repo of ['o/old', 'o/new', 'o/bare']) {
      console.log(`# phone width, ${{ 'o/old': 'older page', 'o/new': 'newer page', 'o/bare': 'sidebar left out of the page' }[repo]}`);
      await go(`/${repo}/actions`);
      if (repo === 'o/bare') await js(`document.querySelector('.side').remove()`);
      await until(boxes, 1, 'one box'); await until(spot, 'MAIN', 'above the runs'); await until(visible, 1, 'visible');
      await until(`getComputedStyle(document.querySelector('#actions-search-root')).marginTop`, '16px', 'spaced from the tab bar');
      await type('prod deploy'); await until(flows, ['Deploy to Production'], 'finds a hidden workflow');
      await until(status, '1 of 45 workflows, 0 of the latest 100 runs', 'loaded everything');
      await search('login'); await until(runs, ['Bump login library'], 'finds a run');
      if (repo === 'o/old') {
        await shot('phone.png');
        await rect(1200); await until(spot, 'DIV', 'moves to the sidebar when the screen gets wide');
        await until(`getComputedStyle(document.querySelector('#actions-search-root')).marginTop`, '0px', 'with the sidebar spacing');
        await until(runs, ['Bump login library'], 'and keeps the search');
        await until(`document.activeElement.matches('#actions-search-root input')`, true, 'and the focus');
        await rect(500); await until(spot, 'MAIN', 'and moves back');
      }
    }
    await go('/o/old/actions/runs/8940'); await new Promise((r) => setTimeout(r, 400));
    await until(boxes, 0, 'no box on a single run on a phone');
    await rect(1200);

    console.log('# moving around');
    await swap('/o/r', 'Code'); await until(boxes, 0, 'box gone after in-page navigation away');
    await swap('/o/two/actions', actions('o/two')); await until(boxes, 1, 'box back in another repository');
    await type('login'); await until(`[...document.querySelectorAll('[role=option]')].map(e => e.pathname)`, ['/o/two/actions/runs/8940'], 'results belong to the new repository');
    await type('\uE00C'); await until(runs, [], 'Escape clears the search');

    const favorites = group('Favorites');
    const star = (name) => `#actions-search-root button[aria-label="Favorite: ${name}"]`;
    const pressed = (name) => `document.querySelector('${star(name)}')?.getAttribute('aria-pressed')`;
    const clickStar = async (name) => call('POST', `${sid}/element/${await find(star(name))}/click`, {});
    for (const repo of ['o/old', 'o/new']) {
      console.log(`# favorites, ${repo === 'o/new' ? 'newer' : 'older'} page`);
      await go(`/${repo}/actions`);
      await until(boxes, 1, 'one box'); await until(favorites, [], 'no favorites at first');
      await type('workflow 39'); await until(pressed('Workflow 39'), 'false', 'a result has an empty star');
      await clickStar('Workflow 39'); await until(pressed('Workflow 39'), 'true', 'clicking the star fills it');
      await until('location.pathname', `/${repo}/actions`, 'and does not open the workflow');
      await until(`document.activeElement.getAttribute('aria-label')`, 'Favorite: Workflow 39', 'and keeps the focus on the star');
      await search('workflow'); await until(`${flows}.slice(0, 2)`, ['Workflow 39', 'Workflow 1'], 'favorites come first in the results');
      await type('\uE00C'); await until(favorites, ['Workflow 39'], 'an empty box lists the favorites');
      requests.length = 0;
      await go(`/${repo}/actions`); await until(favorites, ['Workflow 39'], 'favorites are there after a reload');
      assert(!requests.some((r) => /page=|partial/.test(r.path))); console.log('ok - without asking GitHub for anything');
      await shot(`favorites-${repo.slice(2)}.png`);
      await type('\uE007'); await until('location.pathname', `/${repo}/actions`, 'Enter in an empty box opens nothing');
      await type('\uE015\uE007'); await until('location.pathname', `/${repo}/actions/workflows/wf-39.yml`, 'arrow down and Enter opens the favorite');
      await until(favorites, ['Workflow 39'], 'favorites are on a workflow page too');
      await clickStar('Workflow 39'); await until(favorites, [], 'clicking a filled star removes it');
      await until(`document.activeElement.matches('#actions-search-root input')`, true, 'and the focus goes to the search box');
      await go(`/${repo}/actions`); await until(boxes, 1, 'one box'); await until(favorites, [], 'still gone after a reload');
    }
    await type('workflow 39'); await until(pressed('Workflow 39'), 'false', 'star ready'); await clickStar('Workflow 39');
    await until(pressed('Workflow 39'), 'true', 'starred in one repository');
    await go('/o/two/actions'); await until(boxes, 1, 'one box'); await until(favorites, [], 'not a favorite in another repository');

    console.log('# GitHub refusing');
    failPages = true;
    await go('/o/r/actions'); await type('workflow 3');
    await until(status, '1 of 10 workflows, 0 of the latest 0 runs. Some workflows could not be loaded. Some runs could not be loaded.', 'says what is missing');
    await until(flows, ['Workflow 3'], 'still searches what is shown');
    failPages = false; await type('9');
    await until(flows, ['Workflow 39'], 'recovers on the next keystroke');
    await until(status, '1 of 45 workflows, 2 of the latest 100 runs', 'and loads the rest (Commit 39 and run #139 match too)');
  } finally {
    if (sid) await call('DELETE', sid).catch(() => {});
    gecko.kill(); server.close(); server.closeAllConnections();
  }
})().then(() => console.log('PASS'), (e) => { console.error('FAIL', e); process.exitCode = 1; });
