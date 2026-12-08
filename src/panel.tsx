// PR Rail: open pull requests and issues for the signed-in GitHub account, grouped by repo.
// Layers, each optional: what needs you → repos → an item's details and actions → settings.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Collapsible,
  EmptyState,
  Grid,
  Heading,
  IconButton,
  Input,
  KeyValue,
  List,
  ListItem,
  Markdown,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  shell,
  Skeleton,
  Stack,
  Switch,
  Text,
  update
} from 'orca'
import { needReason, needsYou, STALE_MS } from './protocol'
import type { Agent, Detail, Item, Links, Repo, Scope, Snapshot } from './protocol'

const SCOPES: { value: Scope; label: string }[] = [
  { value: 'involves', label: 'Everything involving me' },
  { value: 'author', label: 'Created by me' },
  { value: 'assignee', label: 'Assigned to me' },
  { value: 'review-requested', label: 'Awaiting my review' }
]

const AGENTS: { value: Agent; label: string }[] = [
  { value: 'claude', label: 'Claude Code' },
  { value: 'codex', label: 'Codex' }
]

const scope = atom<Scope>('scope', 'involves', { persist: 'plugin' })
const expanded = atom<string[]>('expanded', [], { persist: 'plugin' })
// In storage so the worker sees them too (status bar, notifications, new workspaces).
const hidden = atom<string[]>('hidden', [], { persist: 'storage' })
const agent = atom<Agent>('agent', 'claude', { persist: 'storage' })
const notify = atom<boolean>('notify', true, { persist: 'storage' })

const snapshot = atom<Snapshot | null>(null)
const links = atom<Links>({ projects: {}, workspaces: {} })
const loading = atom(false)
const error = atom<string | null>(null)
const filter = atom('filter', '')
/** The one item whose details are open. */
const selected = atom<string | null>('selected', null)
const details = atom<Record<string, Detail | { error: string }>>({})
/** Repo groups showing every item instead of the first few. */
const showAll = atom<string[]>([])
const PREVIEW = 5
const starting = atom<string | null>(null)
const startError = atom<{ url: string; message: string } | null>(null)

async function refresh(): Promise<void> {
  const current = read(scope)
  set(loading, true)
  set(error, null)
  try {
    const next = await plugin.request('github.fetch', { scope: current })
    if (read(scope) === current) set(snapshot, next)
    set(details, {})
  } catch (e) {
    set(error, e instanceof Error ? e.message : String(e))
  } finally {
    set(loading, false)
  }
  void loadLinks()
}

async function loadLinks(): Promise<void> {
  try {
    set(links, await plugin.request('orca.links'))
  } catch {
    // Without links the panel still works; it just can't start or find workspaces.
  }
}

async function load(): Promise<void> {
  set(snapshot, await plugin.request('github.cached', { scope: read(scope) }))
  await refresh()
}

function changeScope(value: string): void {
  set(scope, value as Scope)
  set(snapshot, null)
  void load()
}

function toggleRepo(name: string): void {
  update(expanded, (list) => (list.includes(name) ? list.filter((n) => n !== name) : [...list, name]))
}

async function toggleItem(item: Item): Promise<void> {
  if (read(selected) === item.url) return set(selected, null)
  set(selected, item.url)
  if (read(details)[item.url]) return
  try {
    const detail = await plugin.request('github.detail', { url: item.url })
    update(details, (d) => ({ ...d, [item.url]: detail }))
  } catch (e) {
    update(details, (d) => ({ ...d, [item.url]: { error: e instanceof Error ? e.message : String(e) } }))
  }
}

async function startWork(item: Item): Promise<void> {
  set(starting, item.url)
  set(startError, null)
  try {
    await plugin.request('work.start', { item })
    void loadLinks()
  } catch (e) {
    set(startError, { url: item.url, message: e instanceof Error ? e.message : String(e) })
  } finally {
    set(starting, null)
  }
}

function setHidden(name: string, hide: boolean): void {
  update(hidden, (list) => (hide ? [...list.filter((n) => n !== name), name] : list.filter((n) => n !== name)))
  // Let the persisted write land before the worker reads it.
  setTimeout(() => void plugin.request('counts.refresh'), 500)
}

export function setup(): void {
  void load()
}

// ── Helpers ──────────────────────────────────────────────────────────────

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const shortRepo = (name: string) => name.split('/')[1] ?? name
const isStale = (item: Item) => Date.now() - item.updatedAt > STALE_MS

function matches(repo: Repo, q: string): Repo | null {
  if (!q) return repo
  const needle = q.toLowerCase()
  if (repo.name.toLowerCase().includes(needle)) return repo
  const hit = (i: Item) => i.title.toLowerCase().includes(needle) || `#${i.number}` === needle
  const prs = repo.prs.filter(hit)
  const issues = repo.issues.filter(hit)
  return prs.length || issues.length ? { ...repo, prs, issues } : null
}

function reasonTone(reason: string): 'success' | 'danger' | 'warning' | 'accent' {
  if (reason === 'Ready to merge') return 'success'
  if (reason === 'Review requested') return 'accent'
  if (reason === 'Merge conflict') return 'warning'
  return 'danger'
}

// ── Items ────────────────────────────────────────────────────────────────

function ItemStatus(props: { item: Item; reason: string | null }) {
  const { item, reason } = props
  return (
    <Row gap="xs" wrap>
      {reason ? <Badge tone={reasonTone(reason)}>{reason}</Badge> : null}
      {item.draft ? <Badge>Draft</Badge> : null}
      {item.review === 'approved' && reason !== 'Ready to merge' ? <Badge tone="success">Approved</Badge> : null}
      {item.checks === 'pending' ? <Badge tone="warning">Checks running</Badge> : null}
      {isStale(item) ? <Badge>Stale</Badge> : null}
      <RelativeTime at={item.updatedAt} muted />
    </Row>
  )
}

function ItemDetail(props: { item: Item }) {
  const { item } = props
  const detail = read(details)[item.url]
  const l = read(links)
  const workspaceId = item.branch ? l.workspaces[`${item.repo.toLowerCase()}#${item.branch}`] : undefined
  const canStart = Boolean(l.projects[item.repo.toLowerCase()])
  const busy = read(starting) === item.url
  const failed = read(startError)
  const agentName = AGENTS.find((a) => a.value === read(agent))?.label ?? 'agent'

  const facts: { label: string; value: string; tone?: 'danger' | 'success' }[] = []
  if (detail && !('error' in detail)) {
    if (detail.additions !== undefined)
      facts.push({ label: 'Size', value: `+${detail.additions} −${detail.deletions} · ${plural(detail.files ?? 0, 'file')}` })
    if (item.branch) facts.push({ label: 'Branch', value: detail.base ? `${item.branch} → ${detail.base}` : item.branch })
    if (detail.failedChecks.length)
      facts.push({ label: 'Failing', value: detail.failedChecks.slice(0, 5).join(', '), tone: 'danger' })
    if (detail.reviews.length)
      facts.push({
        label: 'Reviews',
        value: detail.reviews.map((r) => `${r.who} (${r.state.toLowerCase().replace('_', ' ')})`).join(', ')
      })
    if (detail.assignees.length) facts.push({ label: 'Assigned', value: detail.assignees.join(', ') })
    if (item.labels.length) facts.push({ label: 'Labels', value: item.labels.join(', ') })
    if (item.comments) facts.push({ label: 'Comments', value: String(item.comments) })
  }

  return (
    <Box paddingX="sm" paddingY="sm" gap="sm" background="muted" radius="sm">
      {failed?.url === item.url ? <Text size="xs" tone="danger">{failed.message}</Text> : null}
      <Row gap="xs" wrap>
        <Button size="sm" variant="ghost" icon="open-external" onPress={() => shell.openExternal(item.url)}>
          Open
        </Button>
        {workspaceId ? (
          <Button size="sm" variant="solid" tone="accent" icon="folder" onPress={() => plugin.request('workspace.show', { workspaceId })}>
            Go to workspace
          </Button>
        ) : (
          <Button
            size="sm"
            variant="solid"
            tone="accent"
            icon="agent"
            disabled={!canStart || busy}
            tooltip={canStart ? `New worktree with ${agentName} on this ${item.kind === 'pr' ? 'PR' : 'issue'}` : 'Add this repo to Orca to use this'}
            onPress={() => startWork(item)}
          >
            {busy ? 'Starting…' : 'Work on this'}
          </Button>
        )}
      </Row>
      {!detail ? <Skeleton shape="text" lines={3} label="Loading details" /> : null}
      {detail && 'error' in detail ? <Text size="xs" tone="danger">{detail.error}</Text> : null}
      {facts.length ? <KeyValue items={facts} /> : null}
      {detail && !('error' in detail) && detail.body ? (
        <Collapsible title="Description">
          <Markdown content={detail.body} />
        </Collapsible>
      ) : null}
    </Box>
  )
}

function ItemRow(props: { item: Item; showRepo?: boolean }) {
  const { item, showRepo } = props
  const open = read(selected) === item.url
  const reason = needReason(item)
  const where = showRepo ? `${shortRepo(item.repo)}#${item.number}` : `#${item.number}`
  return (
    <Stack gap="xs">
      <List label={item.title}>
        <ListItem
          icon={item.kind === 'pr' ? 'branch' : 'info'}
          title={item.title}
          description={`${where} · ${item.author}`}
          current={open}
          onPress={() => toggleItem(item)}
        >
          <ItemStatus item={item} reason={reason} />
        </ListItem>
      </List>
      {open ? <ItemDetail item={item} /> : null}
    </Stack>
  )
}

function ItemGroup(props: { id: string; label: string; items: Item[] }) {
  const { id, items } = props
  if (!items.length) return null
  const all = read(showAll).includes(id) || items.length <= PREVIEW + 1
  return (
    <Stack gap="xs">
      <SectionHeader label={props.label} count={items.length} />
      {(all ? items : items.slice(0, PREVIEW)).map((item) => (
        <ItemRow key={item.url} item={item} />
      ))}
      {all ? null : (
        <Row>
          <Button size="sm" variant="ghost" icon="expand" onPress={() => update(showAll, (l) => [...l, id])}>
            {`Show all ${items.length}`}
          </Button>
        </Row>
      )}
    </Stack>
  )
}

// ── Repos ────────────────────────────────────────────────────────────────

function RepoCard(props: { repo: Repo; open: boolean; login: string }) {
  const { repo, open, login } = props
  const [owner, name] = repo.name.split('/')
  const needs = needsYou([repo]).length
  return (
    <Box border={open ? 'accent' : true} radius="md" background="card">
      <List label={repo.name}>
        <ListItem
          icon={open ? 'collapse' : 'expand'}
          title={name}
          description={owner === login ? undefined : owner}
          current={open}
          onPress={() => toggleRepo(repo.name)}
        >
          <Row gap="xs">
            {repo.prs.length ? <Badge tone="success">{plural(repo.prs.length, 'PR')}</Badge> : null}
            {repo.issues.length ? <Badge>{plural(repo.issues.length, 'issue')}</Badge> : null}
            {needs ? <Badge tone="warning">{`${needs} need${needs === 1 ? 's' : ''} you`}</Badge> : null}
          </Row>
        </ListItem>
      </List>
      {open ? (
        <Box paddingX="sm" paddingY="sm" gap="md">
          <ItemGroup id={`${repo.name}:prs`} label="Pull requests" items={repo.prs} />
          <ItemGroup id={`${repo.name}:issues`} label="Issues" items={repo.issues} />
          <Row justify="between">
            <Button size="sm" variant="ghost" icon="remove" tooltip="Hide this repo here and in the status bar" onPress={() => setHidden(repo.name, true)}>
              Hide
            </Button>
            <Button size="sm" variant="ghost" icon="open-external" tooltip="Open this repo on GitHub" onPress={() => shell.openExternal(repo.url)}>
              Open
            </Button>
          </Row>
        </Box>
      ) : null}
    </Box>
  )
}

type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

function Stat(props: { value: number; label: string; tone?: Tone }) {
  const tone = props.tone && props.value ? props.tone : undefined
  return (
    <Box border={tone ?? true} radius="md" padding="sm" gap="none" background={tone ?? 'card'}>
      <Heading level={2}>
        <Text tone={tone}>{String(props.value)}</Text>
      </Heading>
      <Text size="xs" muted>
        {props.label}
      </Text>
    </Box>
  )
}

/** One look for every section title: label on the left, count on the right. */
function SectionHeader(props: { label: string; count?: number; tone?: Tone }) {
  return (
    <Row justify="between" align="center">
      <Text size="xs" weight="semibold" tone={props.tone} muted={!props.tone}>
        {props.label.toUpperCase()}
      </Text>
      {props.count !== undefined ? <Badge tone={props.tone}>{String(props.count)}</Badge> : null}
    </Row>
  )
}

// ── Settings ─────────────────────────────────────────────────────────────

function Settings(props: { hiddenRepos: Repo[] }) {
  return (
    <Collapsible title="Settings" description="Agent, notifications and hidden repos">
      <Box gap="md" paddingY="sm">
        <Select
          label="Agent for “Work on this”"
          value={read(agent)}
          options={AGENTS}
          onChange={(v) => set(agent, v as Agent)}
        />
        <Switch label="Notify me when something new needs me" checked={read(notify)} onChange={(v) => set(notify, v)} />
        <Stack gap="xs">
          <SectionHeader label="Hidden repos" count={props.hiddenRepos.length} />
          {props.hiddenRepos.length ? (
            <List label="Hidden repos">
              {props.hiddenRepos.map((repo) => (
                <ListItem
                  key={repo.name}
                  icon="add"
                  title={repo.name}
                  description="Click to show again"
                  onPress={() => setHidden(repo.name, false)}
                />
              ))}
            </List>
          ) : (
            <Text size="xs" muted>
              Expand a repo and press Hide to leave it out of totals and the status bar.
            </Text>
          )}
        </Stack>
      </Box>
    </Collapsible>
  )
}

// ── Panel ────────────────────────────────────────────────────────────────

export default function Panel() {
  const data = read(snapshot)
  const busy = read(loading)
  const failure = read(error)
  const q = read(filter).trim()
  const open = read(expanded)
  const hiddenNames = read(hidden)

  const visible = data ? data.repos.filter((r) => !hiddenNames.includes(r.name)) : []
  const hiddenRepos = data ? data.repos.filter((r) => hiddenNames.includes(r.name)) : []
  const repos = visible.map((r) => matches(r, q)).filter((r): r is Repo => r !== null)
  const needs = needsYou(visible)
  const prCount = visible.reduce((n, r) => n + r.prs.length, 0)
  const issueCount = visible.reduce((n, r) => n + r.issues.length, 0)

  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Stack gap="none">
          <Heading>GitHub</Heading>
          {data ? (
            <Text size="xs" muted>
              @{data.login} · updated <RelativeTime at={data.fetchedAt} muted />
            </Text>
          ) : (
            <Text size="xs" muted>
              Open pull requests and issues
            </Text>
          )}
        </Stack>
        <IconButton icon="refresh" label={busy ? 'Refreshing…' : 'Refresh'} variant="ghost" disabled={busy} onPress={refresh} />
      </Row>

      {failure ? (
        <Callout tone="danger" title="Couldn't reach GitHub" icon="error">
          <Stack gap="sm">
            <Text size="sm">{failure}</Text>
            <Text size="xs" muted>
              PR Rail uses the GitHub CLI. Run `gh auth login` in a terminal, then retry.
            </Text>
            <Row>
              <Button size="sm" variant="outline" icon="refresh" onPress={refresh}>
                Retry
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}

      {!data && busy ? (
        <Stack gap="sm">
          <Skeleton shape="block" />
          <Skeleton shape="text" lines={6} label="Loading from GitHub" />
        </Stack>
      ) : null}

      {data ? (
        <Grid columns={3} gap="sm">
          <Stat value={prCount} label="PRs" tone="success" />
          <Stat value={issueCount} label="Issues" />
          <Stat value={visible.length} label="Repos" />
        </Grid>
      ) : null}

      {data ? (
        needs.length ? (
          <Box border="warning" radius="md" padding="sm">
            <Collapsible title={`Needs you (${needs.length})`} description="Click to show what needs your action">
              <Box gap="sm" paddingY="sm">
                {needs.map(({ item }) => (
                  <ItemRow key={item.url} item={item} showRepo />
                ))}
              </Box>
            </Collapsible>
          </Box>
        ) : (
          <Callout tone="success" icon="check" title="Nothing needs you right now" />
        )
      ) : null}

      {data ? (
        <Stack gap="xs">
          <Select label="Show" labelHidden value={read(scope)} options={SCOPES} onChange={changeScope} />
          <Input label="Filter" labelHidden type="search" placeholder="Filter repos, titles or #number" value={read(filter)} onChange={(v) => set(filter, v)} />
        </Stack>
      ) : null}

      {data && !visible.length ? (
        <EmptyState icon="check" title="All clear" description="Nothing open matches this view." />
      ) : null}

      {visible.length && !repos.length ? (
        <EmptyState icon="search" title="No matches" description={`Nothing matches “${q}”.`}>
          <Button variant="ghost" onPress={() => set(filter, '')}>
            Clear filter
          </Button>
        </EmptyState>
      ) : null}

      <Stack gap="sm">
        {repos.length ? <SectionHeader label="Repositories" count={repos.length} /> : null}
        {repos.map((repo) => (
          <RepoCard key={repo.name} repo={repo} login={data?.login ?? ''} open={q !== '' || open.includes(repo.name)} />
        ))}
      </Stack>

      {data?.truncated ? (
        <Text size="xs" muted>
          Showing the 300 most recently updated items.
        </Text>
      ) : null}

      {data ? <Settings hiddenRepos={hiddenRepos} /> : null}
    </Stack>
  )
}
