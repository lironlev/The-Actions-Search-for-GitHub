'use strict';

// Reads workflows and runs out of GitHub's own pages, using the browser's
// existing login. None of this is a documented interface. GitHub has two
// versions of the Actions page in use: an older one, read from its HTML, and a
// newer one, read from the JSON embedded in it.
const GitHubActions = (() => {
  // The older page's "Show more workflows" row says where the rest of the list
  // is and how many pages there are.
  const SHOW_MORE = '[src*="/actions/workflows_partial"][data-total-pages]';
  const WORKFLOW_LINK = 'a[href*="/actions/workflows/"]';
  const PARALLEL = 4;
  const RUN_PAGES = 4; // GitHub lists 25 runs a page

  const repoOf = (path) => /^\/([^/]+\/[^/]+)\/actions(?:\/|$)/.exec(path)?.[1] ?? null;
  const clean = (text) => String(text ?? '').trim().replace(/\s+/g, ' ');
  const absolute = (href) => new URL(href, location.origin);

  // The run list for this page: one workflow's runs, or all of them.
  function runsPath(path) {
    const repo = repoOf(path);
    const workflow = /\/actions\/workflows\/(.+?)\/?$/.exec(path)?.[1];
    return workflow ? `/${repo}/actions/workflows/${workflow}` : `/${repo}/actions`;
  }

  // --- Reading a page ---------------------------------------------------------

  function embedded(doc) {
    const script = doc.querySelector('script[data-target="react-app.embeddedData"]');
    try {
      return Object.values(JSON.parse(script.textContent).payload).filter(Boolean);
    } catch {
      return [];
    }
  }

  function workflow(name, id, repo) {
    return { name, details: id, note: id, path: `/${repo}/actions/workflows/${id}` };
  }

  function linkedWorkflows(scope, repo) {
    const prefix = `/${repo}/actions/workflows/`;
    return [...scope.querySelectorAll(WORKFLOW_LINK)].flatMap((link) => {
      const { origin, pathname } = absolute(link.getAttribute('href'));
      const name = clean((link.querySelector('.ActionListItem-label') ?? link).textContent);
      if (origin !== location.origin || !pathname.startsWith(prefix) || !name) return [];
      return [workflow(name, pathname.slice(prefix.length), repo)];
    });
  }

  function embeddedWorkflows(routes, repo) {
    const route = routes.find((r) => Array.isArray(r.workflows));
    if (!route) return { workflows: [], workflowTotal: 0 };
    const workflows = route.workflows.flatMap(({ name, path }) => {
      // Workflows GitHub runs itself are listed as "dynamic/<owner>/<name>".
      const id = /^(?:\.github\/workflows|dynamic)\/(.+)$/.exec(path ?? '')?.[1];
      return id && clean(name) ? [workflow(clean(name), id, repo)] : [];
    });
    return { workflows, workflowTotal: Number(route.totalCount) || 0 };
  }

  const OUTCOMES = [
    [/success/i, 'success'],
    [/fail|timed.?out/i, 'failed'],
    [/cancel/i, 'cancelled'],
    [/skip/i, 'skipped'],
    [/progress|running/i, 'running'],
    [/queue|wait|pending|request/i, 'waiting'],
  ];
  const outcomeOf = (text) => OUTCOMES.find(([pattern]) => pattern.test(text))?.[1] ?? '';

  function run({ title, id, number, workflowName, branch, actor, outcome, date }, repo) {
    const parts = [outcome, workflowName, number && `#${number}`, branch, actor].map(clean).filter(Boolean);
    const when = new Date(date ?? NaN);
    const day = Number.isNaN(when.getTime()) ? [] : [when.toLocaleDateString()];
    return {
      name: clean(title),
      details: parts.join(' '),
      note: [...parts, ...day].join(' · '),
      path: `/${repo}/actions/runs/${id}`,
    };
  }

  function embeddedRuns(routes, repo) {
    const route = routes.find((r) => Array.isArray(r.workflowRuns));
    if (!route) return null;
    const runs = route.workflowRuns
      .filter((r) => /^\d+$/.test(r.id) && clean(r.title))
      .map((r) => run({
        title: r.title,
        id: r.id,
        number: r.runNumber,
        workflowName: r.workflowName,
        branch: r.branch?.title,
        actor: r.description?.actorName,
        outcome: outcomeOf(r.state?.conclusion ?? '') || outcomeOf(r.state?.status ?? ''),
        date: r.createdAt?.timestamp,
      }, repo));
    return { runs, runPages: Number(route.totalPages) || 1 };
  }

  function linkedRuns(doc, repo) {
    const runs = [...doc.querySelectorAll('.Box-row')].flatMap((row) => {
      const link = row.querySelector('a[href*="/actions/runs/"][aria-label]');
      const id = /\/actions\/runs\/(\d+)/.exec(link?.getAttribute('href') ?? '')?.[1];
      // "completed successfully:  Run 9016 of CodeQL. The run's title"
      const label = /^(.*?):?\s*Run (\d+) of (.*)$/s.exec(clean(link?.getAttribute('aria-label')));
      if (!id || !label) return [];
      const title = clean(link.textContent) || label[3];
      const workflowName = label[3].endsWith(`. ${title}`) ? label[3].slice(0, -title.length - 2) : label[3];
      return [run({
        title,
        id,
        number: label[2],
        workflowName,
        branch: row.querySelector('a.branch-name')?.getAttribute('title'),
        actor: row.querySelector('a[data-hovercard-type="user"]')?.textContent,
        outcome: outcomeOf(label[1]),
        date: row.querySelector('relative-time, time-ago, time')?.getAttribute('datetime'),
      }, repo)];
    });
    const pages = [...doc.querySelectorAll('.pagination a[href*="page="]')]
      .map((a) => Number(absolute(a.getAttribute('href')).searchParams.get('page')) || 1);
    return { runs, runPages: Math.max(1, ...pages) };
  }

  async function fetchPage(address, page) {
    const url = absolute(address);
    url.searchParams.set('page', page);
    const response = await fetch(url.href, { credentials: 'include', headers: { Accept: 'text/html' } });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    return new DOMParser().parseFromString(await response.text(), 'text/html');
  }

  // --- Collecting ---------------------------------------------------------------

  // Runs `task` for every page, a few at a time, and returns the pages that failed.
  async function forPages(pages, task) {
    const queue = [...pages];
    const failed = [];
    const worker = async () => {
      while (queue.length) {
        const page = queue.shift();
        try {
          await task(page);
        } catch (error) {
          console.warn('Actions Search: could not load page', page, error);
          failed.push(page);
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    return failed;
  }

  const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

  class Collection {
    constructor(path, onChange) {
      this.repo = repoOf(path);
      this.runsPath = runsPath(path);
      this.onChange = onChange;
      this.workflows = new Map();
      this.workflowTotal = 0;
      this.workflowState = 'idle'; // idle, loading, done, failed
      this.runs = new Map();
      this.runPages = null; // unknown until the first page arrives
      this.runPagesWanted = 0;
      this.runPagesRead = new Set();
      this.runState = 'idle';

      this.readSidebar(document);
    }

    // The older page's sidebar. On a phone it may be hidden or arrive late.
    readSidebar(doc) {
      const sidebar = findSidebar(doc);
      if (!sidebar) return;
      this.add(this.workflows, linkedWorkflows(sidebar, this.repo));
      const more = sidebar.querySelector(SHOW_MORE);
      const source = more && absolute(more.getAttribute('src'));
      if (!this.source && source && source.origin === location.origin) {
        this.source = source.href;
        this.hidden = range((Number(more.dataset.currentPage) || 1) + 1, Number(more.dataset.totalPages) || 1);
      }
    }

    add(map, items) {
      const before = map.size;
      for (const item of items) if (!map.has(item.path)) map.set(item.path, item);
      return map.size > before;
    }

    get hasOlderRuns() {
      return this.runPages !== null && this.runPagesWanted < this.runPages;
    }

    async readRunPage(page) {
      const doc = await fetchPage(this.runsPath, page);
      const routes = embedded(doc);
      const { workflows, workflowTotal } = embeddedWorkflows(routes, this.repo);
      this.add(this.workflows, workflows);
      if (!routes.length) this.readSidebar(doc);
      this.workflowTotal = Math.max(this.workflowTotal, workflowTotal);

      const { runs, runPages } = embeddedRuns(routes, this.repo) ?? linkedRuns(doc, this.repo);
      // Only a page that says it is the Actions page may be empty.
      if (!runs.length && !routes.length && !doc.querySelector(WORKFLOW_LINK)) {
        throw new Error('Not an Actions page');
      }
      this.add(this.runs, runs);
      this.runPages = Math.max(this.runPages ?? 1, runPages);
      this.runPagesRead.add(page);
      this.onChange();
    }

    async readWorkflowPage(source, page) {
      const doc = await fetchPage(source, page);
      const items = linkedWorkflows(doc, this.repo);
      if (!items.length) throw new Error('No workflows in GitHub\'s answer');
      const grew = this.add(this.workflows, items);
      this.onChange();
      return grew;
    }

    // Both loaders are safe to call repeatedly: they only ask for what is missing.
    async loadWorkflows() {
      if (this.workflowState === 'loading' || this.workflowState === 'done') return;
      this.workflowState = 'loading';
      this.readSidebar(document);
      // Without a sidebar here, the page as GitHub sends it may still have one.
      const failed = this.source ? [] : await forPages([1], (page) => this.readRunPage(page));
      if (this.source) {
        this.hidden = await forPages(this.hidden, (page) => this.readWorkflowPage(this.source, page));
        this.workflowState = this.hidden.length ? 'failed' : 'done';
      } else {
        // The newer page says how many workflows there are, but may list only some.
        try {
          for (let page = 1; this.workflows.size < this.workflowTotal && page <= 100; page++) {
            const grew = await this.readWorkflowPage(`/${this.repo}/actions/workflows_partial?query=`, page);
            if (!grew && page > Math.ceil(this.workflows.size / 10)) break;
          }
        } catch (error) {
          console.warn('Actions Search: could not load every workflow', error);
        }
        this.workflowState = failed.length || this.workflows.size < this.workflowTotal ? 'failed' : 'done';
      }
      this.onChange();
    }

    async loadRuns({ older = false } = {}) {
      if (this.runState === 'loading') return;
      if (older || !this.runPagesWanted) this.runPagesWanted += RUN_PAGES;
      const missing = () => range(1, Math.min(this.runPagesWanted, this.runPages ?? 1))
        .filter((page) => !this.runPagesRead.has(page));
      if (this.runPages !== null && !missing().length) return;

      this.runState = 'loading';
      this.onChange();
      // The first page says how many there are.
      let failed = this.runPages === null ? await forPages([1], (page) => this.readRunPage(page)) : [];
      if (!failed.length) failed = await forPages(missing(), (page) => this.readRunPage(page));
      this.runState = failed.length ? 'failed' : 'done';
      this.onChange();
    }

    // Newest first. Run ids only go up.
    get newestRuns() {
      const id = (item) => BigInt(item.path.split('/').pop());
      return [...this.runs.values()].sort((a, b) => (id(a) < id(b) ? 1 : -1));
    }
  }

  function findSidebar(doc = document) {
    const anchor =
      doc.querySelector(SHOW_MORE) ??
      doc.querySelector(`nav-list ${WORKFLOW_LINK}, nav ${WORKFLOW_LINK}`);
    return anchor?.closest('nav-list') ?? anchor?.closest('nav') ?? null;
  }

  // Pages that list runs: all of them, or one workflow's.
  const listsRuns = (path) => /^\/[^/]+\/[^/]+\/actions(?:\/workflows\/.+)?\/?$/.test(path);

  return { Collection, findSidebar, listsRuns, repoOf, runsPath, workflow };
})();
