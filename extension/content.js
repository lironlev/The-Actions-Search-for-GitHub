'use strict';

(() => {
  const ROOT_ID = 'actions-search-root';
  const TYPING_PAUSE = 300;

  function element(tag, properties = {}, attributes = {}) {
    const node = Object.assign(document.createElement(tag), properties);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  }

  function createSearch() {
    const github = new GitHubActions.Collection(location.pathname, () => render());
    const oneWorkflow = github.runsPath !== `/${github.repo}/actions`;
    let results = [];
    let active = -1;
    let timer;

    const root = element('div', { id: ROOT_ID });
    const input = element(
      'input',
      { type: 'search', placeholder: 'Search workflows and runs', autocomplete: 'off', spellcheck: false },
      {
        'aria-label': 'Search workflows and runs',
        role: 'combobox',
        'aria-expanded': 'false',
        'aria-controls': `${ROOT_ID}-results`,
        'aria-autocomplete': 'list',
      },
    );
    const status = element('p', { className: 'actions-search-status', hidden: true }, { role: 'status' });
    const box = element(
      'div',
      { id: `${ROOT_ID}-results`, className: 'actions-search-results', hidden: true },
      { role: 'listbox', 'aria-label': 'Matching workflows and runs' },
    );
    const older = element('button', { type: 'button', textContent: 'Search older runs', hidden: true });
    root.append(input, status, box, older);

    const rows = () => box.querySelectorAll('[role="option"]');

    function setActive(index, scroll = true) {
      active = index;
      rows().forEach((row, i) => row.setAttribute('aria-selected', String(i === index)));
      const row = rows()[index];
      if (row) {
        input.setAttribute('aria-activedescendant', row.id);
        if (scroll) row.scrollIntoView({ block: 'nearest' });
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    }

    function describe(workflows, runs) {
      const total = Math.max(github.workflows.size, github.workflowTotal);
      const lines = [`${workflows.length} of ${total} workflows, ${runs.length} of the latest ${github.runs.size} runs`];
      if (oneWorkflow) lines[0] += ' of this workflow';
      if (github.workflowState === 'loading' || github.runState === 'loading') lines.push('Loading more…');
      if (github.workflowState === 'failed') lines.push('Some workflows could not be loaded.');
      if (github.runState === 'failed') lines.push('Some runs could not be loaded.');
      return lines.join('. ').replace(/\.\. /g, '. ');
    }

    function group(title, items, offset) {
      if (!items.length) return [];
      const node = element('div', {}, { role: 'group', 'aria-label': title });
      node.append(
        element('strong', { textContent: title }, { 'aria-hidden': 'true' }),
        ...items.map((item, i) => {
          const row = element(
            'a',
            { id: `${ROOT_ID}-result-${offset + i}`, href: location.origin + item.path, tabIndex: -1 },
            { role: 'option' },
          );
          row.append(element('span', { textContent: item.name }), element('small', { textContent: item.note }));
          return row;
        }),
      );
      return [node];
    }

    function render() {
      const query = input.value.trim();
      const selected = results[active]?.path;
      const scrolled = box.scrollTop;
      const workflows = ActionsSearch.rank([...github.workflows.values()], query);
      const runs = ActionsSearch.filter(github.newestRuns, query);
      results = [...workflows, ...runs];

      box.replaceChildren(...group('Workflows', workflows, 0), ...group('Runs', runs, workflows.length));
      box.hidden = !results.length;
      box.scrollTop = scrolled;
      input.setAttribute('aria-expanded', String(results.length > 0));
      status.hidden = !query;
      status.textContent = query ? describe(workflows, runs) : '';
      older.hidden = !query || !github.hasOlderRuns;
      older.disabled = github.runState === 'loading';

      // Keep the highlighted row highlighted when more results arrive.
      const kept = results.findIndex((item) => item.path === selected);
      setActive(kept !== -1 ? kept : results.length ? 0 : -1, false);
    }

    input.addEventListener('focus', () => github.loadWorkflows());
    input.addEventListener('input', () => {
      active = -1;
      box.scrollTop = 0;
      github.loadWorkflows();
      render();
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (input.value.trim()) github.loadRuns();
      }, TYPING_PAUSE);
    });
    older.addEventListener('click', () => {
      github.loadRuns({ older: true });
      // On a phone, focusing would bring the keyboard up over the results.
      if (matchMedia('(pointer: fine)').matches) input.focus();
    });
    input.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        input.value = '';
        render();
      } else if (event.key === 'Enter' && results[active]) {
        rows()[active].click();
      } else if (event.key === 'ArrowDown' && results.length) {
        setActive((active + 1) % results.length);
      } else if (event.key === 'ArrowUp' && results.length) {
        setActive((active - 1 + results.length) % results.length);
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    });

    return root;
  }

  // --- Keeping the box on the page -------------------------------------------

  let current = null; // { path, root }

  const isVisible = (node) => node.getClientRects().length > 0;

  // Above the workflow list or, where a narrow screen hides that, above the runs.
  function findPlace() {
    const sidebar = GitHubActions.findSidebar();
    if (sidebar && isVisible(sidebar)) return { parent: sidebar.parentElement, before: sidebar, sidebar };
    if (!GitHubActions.listsRuns(location.pathname)) return null;
    const content = [...document.querySelectorAll('#repo-content-turbo-frame, main')].find(isVisible);
    if (!content) return null;
    const first = content.firstElementChild;
    return { parent: content, before: first?.id === ROOT_ID ? first.nextElementSibling : first };
  }

  function place(root) {
    const spot = findPlace();
    if (!spot) return false;
    const { parent, before } = spot;
    root.classList.toggle('actions-search-above-runs', !spot.sidebar);
    if (root.parentElement !== parent || root.nextElementSibling !== before) {
      const focused = document.activeElement?.closest(`#${ROOT_ID}`) ? document.activeElement : null;
      parent.insertBefore(root, before);
      focused?.focus({ preventScroll: true });
    }
    return true;
  }

  function refresh() {
    const path = GitHubActions.repoOf(location.pathname) && GitHubActions.runsPath(location.pathname);
    if (current && (current.path !== path || !current.root.isConnected || !place(current.root))) {
      current.root.remove();
      current = null;
    }
    if (!path || current || !findPlace()) return;
    document.getElementById(ROOT_ID)?.remove(); // left over from GitHub's page cache
    const root = createSearch();
    place(root);
    current = { path, root };
  }

  // GitHub swaps page content without a full page load, so watch for that.
  let scheduled = false;
  function scheduleRefresh() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      refresh();
    }, 100);
  }
  new MutationObserver(scheduleRefresh).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('resize', scheduleRefresh); // turning a phone can show or hide the sidebar
  refresh();
})();
