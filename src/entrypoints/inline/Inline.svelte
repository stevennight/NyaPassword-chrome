<script lang="ts">
  import { onMount } from 'svelte';
  import { avatar } from '$lib/ui.svelte';
  import Logo from '../../../../common/web/src/components/Logo.svelte';
  import { send, type BindMatch, type Candidate, type Context } from '../../lib/rpc';
  import { defaultBindMatch, isSecureWebOrigin, supportsDomainBind } from '../../lib/bind';

  const n = new URLSearchParams(location.search).get('n') ?? '';
  let ctx = $state<Context | null>(null);
  let error = $state('');
  let password = $state('');
  let busy = $state(false);
  /** A "使用前需要验证" item the user picked: the master password first. */
  let verifying = $state<{ item: Candidate; unmatched?: boolean; bind?: BindMatch } | null>(null);
  let vpw = $state('');
  /** An unmatched login picked from search: ask the user to confirm filling and optional binding. */
  let confirming = $state<Candidate | null>(null);
  let bindMatch = $state<BindMatch>('domain');
  /** Search across all login items when the current site has no bound login (or the user wants another). */
  let searching = $state(false);
  let q = $state('');
  let results = $state<Candidate[]>([]);
  let searchSeq = 0;
  let searchInput = $state<HTMLInputElement>();

  let poll: ReturnType<typeof setTimeout> | undefined;

  onMount(() => {
    void load();
    return () => clearTimeout(poll);
  });

  async function load() {
    try {
      show(await send<Context>({ t: 'ctx:get', n }));
    } catch (e) {
      error = (e as { message: string }).message;
    }
  }

  /** While the desktop app is being asked to unlock, look again now and then. */
  function show(view: Context) {
    ctx = view;
    clearTimeout(poll);
    if (view.locked && view.desktop?.waiting) poll = setTimeout(() => void load(), 1500);
  }

  async function askDesktop() {
    error = '';
    try {
      show(await send<Context>({ t: 'ctx:desktop', n }));
    } catch (e) {
      error = (e as { message: string }).message;
    }
  }

  async function unlock(e: Event) {
    e.preventDefault();
    busy = true;
    error = '';
    try {
      show(await send<Context>({ t: 'ctx:unlock', n, password }));
      password = '';
    } catch (err) {
      error = (err as { code: string }).code === 'wrong_password' ? '主密码不正确' : (err as { message: string }).message;
    } finally {
      busy = false;
    }
  }

  function openSearch() {
    searching = true;
    error = '';
    queueMicrotask(() => searchInput?.focus());
  }

  function exitSearch() {
    searching = false;
    q = '';
    results = [];
    error = '';
  }

  async function onSearch() {
    const seq = ++searchSeq;
    error = '';
    const query = q.trim();
    if (!query) {
      results = [];
      return;
    }
    try {
      const list = await send<Candidate[]>({ t: 'ctx:search', n, query });
      if (seq === searchSeq) results = list;
    } catch (e) {
      if (seq === searchSeq) error = (e as { message: string }).message;
    }
  }

  function pick(c: Candidate, fromSearch = false) {
    error = '';
    if (fromSearch && !c.bound) {
      confirming = c;
      bindMatch = ctx?.origin ? defaultBindMatch(ctx.origin) : 'domain';
      return;
    }
    void runFill(c);
  }

  async function runFill(c: Candidate, opts?: { unmatched?: boolean; bind?: BindMatch }) {
    error = '';
    if (c.reprompt) {
      verifying = { item: c, unmatched: opts?.unmatched, bind: opts?.bind };
      vpw = '';
      return;
    }
    busy = true;
    try {
      await send({ t: 'ctx:fill', n, vault_id: c.vault_id, item_id: c.item_id, unmatched: opts?.unmatched, bind: opts?.bind });
    } catch (e) {
      error = (e as { message: string }).message;
    } finally {
      busy = false;
    }
  }

  /** The service worker checks the password, then fills this item once. */
  async function verifyAndFill(e: Event) {
    e.preventDefault();
    if (!verifying || busy) return;
    const { item: c, unmatched, bind } = verifying;
    busy = true;
    error = '';
    try {
      await send({ t: 'ctx:verify', n, vault_id: c.vault_id, item_id: c.item_id, password: vpw });
      vpw = '';
      await send({ t: 'ctx:fill', n, vault_id: c.vault_id, item_id: c.item_id, unmatched, bind });
    } catch (err) {
      error = (err as { code: string }).code === 'wrong_password' ? '主密码不正确' : (err as { message: string }).message;
    } finally {
      busy = false;
    }
  }

  const generate = (what: 'password' | 'username' = 'password') => send({ t: 'ctx:generate', n, what }).catch((e) => (error = e.message));
  const close = () => send({ t: 'ctx:cancel', n });
  const openVault = () => chrome.tabs.create({ url: chrome.runtime.getURL('/vault.html') });
  // card / identity menus list every such item; login menus default to this site's
  const template = $derived(ctx?.fieldKind === 'card' ? 'credit_card' : ctx?.fieldKind === 'identity' ? 'identity' : 'login');
  const emptyText = $derived(template === 'credit_card' ? '还没有保存银行卡' : template === 'identity' ? '还没有保存身份信息' : '没有保存这个网站的登录');
  const hasBound = $derived((ctx?.candidates?.length ?? 0) > 0);
  const showSearch = $derived(template === 'login' && (!hasBound || searching));
  const domainBindable = $derived(!!ctx?.origin && supportsDomainBind(ctx.origin));
  const insecure = $derived(!!ctx?.origin && !isSecureWebOrigin(ctx.origin));
  const targetSite = $derived(ctx?.site || ctx?.host || '');

  function onKeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    if (verifying) {
      verifying = null;
      error = '';
    } else if (confirming) {
      confirming = null;
      error = '';
    } else if (searching && hasBound) {
      exitSearch();
    } else {
      void close();
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="menu">
  <div class="h"><Logo size={14} /><span class="grow">NyaPassword · {ctx?.host ?? ''}</span><button class="x" onclick={close} aria-label="关闭">✕</button></div>
  {#if error}<div class="err">{error}</div>{/if}
  {#if ctx?.topHost}<div class="warn">⚠ 这个登录框属于嵌入的 <b>{ctx.host}</b>，不是你正在访问的 {ctx.topHost}。确认可信再填写。</div>{/if}
  {#if ctx && ctx.locked}
    {#if ctx.desktop?.waiting}
      <div class="desk">请在 NyaPassword 桌面端完成解锁…<span class="faint">也可以在下面输入主密码</span></div>
    {:else if ctx.desktop?.error}
      <div class="desk">桌面端没有解锁：{ctx.desktop.error}</div>
    {/if}
    <form class="unlock" onsubmit={unlock}>
      <!-- a menu that opened on field focus must not take the focus from the page -->
      <!-- svelte-ignore a11y_autofocus -->
      <input type="password" bind:value={password} placeholder="主密码解锁" autofocus={ctx.explicit} />
      <button disabled={busy || !password}>{busy ? '…' : '解锁'}</button>
    </form>
    {#if ctx.desktop && !ctx.desktop.waiting}
      <div class="foot"><span class="grow"></span><button onclick={askDesktop}>用桌面端解锁</button></div>
    {/if}
  {:else if ctx && verifying}
    <form class="verify" onsubmit={verifyAndFill}>
      <div class="vt">🔒 <b>{verifying.item.title}</b> 需要验证</div>
      <div class="vs">这个条目设置了“使用前需要验证”，{verifying.bind ? '填写并绑定' : '填写'}前请输入主密码。</div>
      <div class="unlock">
        <!-- svelte-ignore a11y_autofocus -->
        <input type="password" bind:value={vpw} placeholder="主密码" autofocus disabled={busy} />
        <button disabled={busy || !vpw}>{busy ? '…' : verifying.bind ? '填写并绑定' : '填写'}</button>
      </div>
      <button type="button" class="back" onclick={() => { verifying = null; error = ''; }}>‹ 返回</button>
    </form>
  {:else if ctx && confirming}
    {@const a = avatar(confirming.title, 'login')}
    <div class="confirm">
      <div class="vt">确认填写到 <b>{ctx.host}</b></div>
      <div class="vs">该条目尚未绑定当前网站，请确认网站地址可信后再继续。</div>
      {#if insecure}<div class="warn inline-warn">⚠ 当前页面未加密（http），确认可信再填写。</div>{/if}
      <div class="card">
        <span class="ico" style="background:{a.color}">{a.letter}</span>
        <span class="grow">
          <span class="t">{confirming.reprompt ? '🔒 ' : ''}{confirming.title}</span>
          <span class="s">{confirming.username || '（无用户名）'}</span>
          {#if confirming.urls?.length}
            <span class="faint urls">已绑定：{confirming.urls.join('、')}</span>
          {/if}
        </span>
      </div>
      {#if confirming.read_only}
        <div class="faint">此条目为只读，仅支持本次填写，无法绑定当前网站。</div>
      {:else if domainBindable}
        <div class="mode-grp" role="radiogroup" aria-label="绑定方式">
          <button type="button" role="radio" aria-checked={bindMatch === 'domain'} class="mode" class:on={bindMatch === 'domain'} onclick={() => (bindMatch = 'domain')}>
            <span class="mt">域名匹配</span>
            <span class="ms">{targetSite}（含子域）</span>
          </button>
          <button type="button" role="radio" aria-checked={bindMatch === 'host'} class="mode" class:on={bindMatch === 'host'} onclick={() => (bindMatch = 'host')}>
            <span class="mt">主机匹配</span>
            <span class="ms">仅 {ctx.host}</span>
          </button>
        </div>
      {:else}
        <div class="faint">绑定方式：主机匹配（仅 {ctx.host}）</div>
      {/if}
      <div class="c-acts">
        <button type="button" class="back" disabled={busy} onclick={() => { confirming = null; error = ''; }}>‹ 返回</button>
        <span class="grow"></span>
        <button type="button" class="btn-sec" disabled={busy} onclick={() => runFill(confirming!, { unmatched: true })}>仅本次填写</button>
        {#if !confirming.read_only}
          <button type="button" class="btn-pri" disabled={busy} onclick={() => runFill(confirming!, { unmatched: true, bind: bindMatch })}>填写并绑定</button>
        {/if}
      </div>
    </div>
  {:else if ctx}
    {#if showSearch}
      <div class="search-bar">
        <!-- a menu that opened on field focus must not take the focus from the page -->
        <!-- svelte-ignore a11y_autofocus -->
        <input
          bind:this={searchInput}
          type="search"
          bind:value={q}
          oninput={onSearch}
          placeholder="搜索全部登录条目（支持拼音）"
          autofocus={ctx.explicit || searching}
        />
        {#if hasBound && searching}
          <button type="button" class="s-back" onclick={exitSearch}>返回</button>
        {/if}
      </div>
    {/if}
    <div class="list">
      {#if showSearch && q.trim()}
        {#each results as c (`${c.vault_id}/${c.item_id}`)}
          {@const a = avatar(c.title, 'login')}
          <button class="opt" onclick={() => pick(c, true)}>
            <span class="ico" style="background:{a.color}">{a.letter}</span>
            <span class="grow">
              <span class="t">{c.username || c.title}</span>
              <span class="s">{c.title}{c.urls?.length && !c.bound ? ` · ${c.urls[0]}` : ''}{c.has_totp ? ' · 含验证码' : ''}</span>
            </span>
            {#if c.reprompt}<span class="lock" title="使用前需要验证">🔒</span>{/if}
            {#if c.bound}<span class="badge">已绑定</span>{/if}
          </button>
        {:else}
          <div class="empty">没有匹配的登录条目</div>
        {/each}
      {:else if showSearch && searching}
        <div class="empty">输入名称、用户名或拼音搜索全部登录条目</div>
      {:else}
        {#each ctx.candidates ?? [] as c (`${c.vault_id}/${c.item_id}`)}
          {@const a = avatar(c.title, template)}
          <button class="opt" onclick={() => pick(c)}>
            <span class="ico" style="background:{a.color}">{a.letter}</span>
            {#if template === 'login'}
              <span class="grow"><span class="t">{c.username || c.title}</span><span class="s">{c.title}{c.has_totp ? ' · 含验证码' : ''}</span></span>
            {:else}
              <span class="grow"><span class="t">{c.title}</span><span class="s">{c.username}</span></span>
            {/if}
            {#if c.reprompt}<span class="lock" title="使用前需要验证">🔒</span>{/if}
            {#if c.passkeys}<span class="badge">passkey</span>{/if}
          </button>
        {:else}
          <div class="empty">{emptyText}</div>
        {/each}
      {/if}
    </div>
    <div class="foot">
      {#if template === 'login' && hasBound && !searching}<button onclick={openSearch}>搜索其他账号</button>{/if}
      <!-- a sign-up form (or a site with no saved login) may want a new username -->
      {#if template === 'login' && ctx.fieldKind === 'username' && !ctx.email && (ctx.isNew || !ctx.candidates?.length)}<button onclick={() => generate('username')}>生成用户名</button>{/if}
      {#if template === 'login' && (ctx.isNew || ctx.fieldKind === 'password')}<button onclick={() => generate()}>⚿ 生成强密码</button>{/if}
      <span class="grow"></span>
      <button onclick={openVault}>打开 NyaPassword</button>
    </div>
  {/if}
</div>

<style>
  :global(html), :global(body) { background: transparent; }
  .menu { height: 100vh; display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; }
  .h { display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--text-3); padding: 7px 10px; }
  .x { border: 0; background: none; color: var(--text-3); cursor: pointer; }
  .search-bar { display: flex; align-items: center; gap: 6px; padding: 0 8px 6px; }
  .search-bar input { flex: 1; min-width: 0; border: 1px solid var(--border); border-radius: 8px; padding: 6px 9px; font-size: 12.5px; background: var(--surface-2); color: var(--text); }
  .search-bar input:focus { outline: none; border-color: var(--accent); }
  .s-back { border: 0; background: none; color: var(--accent); font-size: 12px; cursor: pointer; padding: 4px 6px; border-radius: 6px; flex: none; }
  .s-back:hover { background: var(--surface-2); }
  .list { flex: 1; overflow: auto; padding: 0 6px; }
  .opt { display: flex; align-items: center; gap: 10px; width: 100%; border: 0; background: none; padding: 7px 8px; border-radius: 8px; text-align: left; }
  .opt:hover, .opt:focus { background: var(--sel); outline: none; }
  .ico { width: 28px; height: 28px; border-radius: 7px; display: grid; place-items: center; color: #fff; font-weight: 700; font-size: 12px; flex: none; }
  .t, .s, .urls { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .s { font-size: 12px; color: var(--text-2); }
  .empty { padding: 18px 8px; color: var(--text-3); font-size: 13px; text-align: center; }
  .foot { display: flex; flex-wrap: wrap; gap: 2px 6px; border-top: 1px solid var(--border); padding: 6px 8px; }
  .foot button { border: 0; background: none; color: var(--accent); font-size: 12.5px; cursor: pointer; padding: 4px 6px; border-radius: 6px; }
  .foot button:hover { background: var(--surface-2); }
  .unlock { display: flex; gap: 6px; padding: 10px; }
  .unlock input { flex: 1; border: 1px solid var(--border); border-radius: 8px; padding: 8px; background: var(--surface-2); min-width: 0; }
  .unlock button { border: 0; background: var(--accent); color: var(--accent-text); border-radius: 8px; padding: 0 14px; font-weight: 600; }
  .warn { font-size: 12px; background: var(--warn-bg, #fff4e0); color: var(--warn, #8a5300); border-radius: 8px; margin: 0 8px 6px; padding: 6px 8px; line-height: 1.4; }
  .inline-warn { margin: 0; }
  .err { color: var(--bad); font-size: 12.5px; padding: 0 10px 6px; }
  .desk { font-size: 12.5px; padding: 4px 10px 0; display: flex; flex-direction: column; gap: 2px; }
  .faint { color: var(--text-3); font-size: 11.5px; }
  .lock { font-size: 11px; opacity: .7; }
  .verify { display: flex; flex-direction: column; gap: 4px; padding: 4px 6px; }
  .verify .unlock { padding: 6px 4px; }
  .confirm { flex: 1; overflow: auto; display: flex; flex-direction: column; gap: 8px; padding: 4px 10px 10px; }
  .card { display: flex; align-items: center; gap: 9px; padding: 8px; border-radius: 8px; background: var(--surface-2); min-width: 0; }
  .card .grow { min-width: 0; }
  .mode-grp { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .mode { display: flex; flex-direction: column; gap: 2px; padding: 6px 8px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface-2); text-align: left; cursor: pointer; min-width: 0; }
  .mode.on { border-color: var(--accent); background: var(--sel); }
  .mt { font-size: 12px; font-weight: 600; color: var(--text); }
  .ms { font-size: 11px; color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .c-acts { display: flex; align-items: center; gap: 6px; margin-top: auto; padding-top: 2px; }
  .btn-sec { border: 1px solid var(--border); background: var(--surface-2); color: var(--text); border-radius: 8px; padding: 6px 10px; font-size: 12.5px; cursor: pointer; }
  .btn-sec:hover { border-color: var(--accent); }
  .btn-pri { border: 0; background: var(--accent); color: var(--accent-text); border-radius: 8px; padding: 6px 12px; font-size: 12.5px; font-weight: 600; cursor: pointer; }
  .btn-sec:disabled, .btn-pri:disabled { opacity: .6; cursor: default; }
  .vt { font-size: 13.5px; padding: 0 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .vs { font-size: 12px; color: var(--text-2); padding: 0 2px; line-height: 1.4; }
  .back { align-self: flex-start; border: 0; background: none; color: var(--accent); font-size: 12.5px; cursor: pointer; padding: 4px; }
</style>
