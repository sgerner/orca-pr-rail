// PR Rail: open pull requests and issues for the signed-in GitHub account, grouped by repo.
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
  List,
  ListItem,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  shell,
  Skeleton,
  Stack,
  Text,
  update
} from 'orca'
import type { Item, Repo, Scope, Snapshot } from './protocol'

const SCOPES: { value: Scope; label: string }[] = [
  { value: 'involves', label: 'Everything involving me' },
  { value: 'author', label: 'Created by me' },
  { value: 'assignee', label: 'Assigned to me' },
  { value: 'review-requested', label: 'Awaiting my review' }
]

const scope = atom<Scope>('scope', 'involves', { persist: 'plugin' })
const expanded = atom<string[]>('expanded', [], { persist: 'plugin' })
/** Repos the person chose to hide; in storage so the worker's status bar counts skip them too. */
const hidden = atom<string[]>('hidden', [], { persist: 'storage' })
const snapshot = atom<Snapshot | null>(null)
const loading = atom(false)
const error = atom<string | null>(null)
const filter = atom('filter', '')

async function refresh(): Promise<void> {
  const current = read(scope)
  set(loading, true)
  set(error, null)
  try {
    const next = await plugin.request('github.fetch', { scope: current })
    if (read(scope) === current) set(snapshot, next)
  } catch (e) {
    set(error, e instanceof Error ? e.message : String(e))
  } finally {
    set(loading, false)
  }
}

async function load(): Promise<void> {
  const cached = await plugin.request('github.cached', { scope: read(scope) })
  set(snapshot, cached)
  await refresh()
}

function changeScope(value: string): void {
  set(scope, value as Scope)
  set(snapshot, null)
  void load()
}

function toggle(name: string): void {
  update(expanded, (list) => (list.includes(name) ? list.filter((n) => n !== name) : [...list, name]))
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

function needsAttention(item: Item): boolean {
  return item.checks === 'failure' || item.review === 'changes'
}

function matches(repo: Repo, q: string): Repo | null {
  if (!q) return repo
  const needle = q.toLowerCase()
  if (repo.name.toLowerCase().includes(needle)) return repo
  const hit = (i: Item) => i.title.toLowerCase().includes(needle) || `#${i.number}` === needle
  const prs = repo.prs.filter(hit)
  const issues = repo.issues.filter(hit)
  return prs.length || issues.length ? { ...repo, prs, issues } : null
}

// ── Pieces ───────────────────────────────────────────────────────────────

function Stat(props: { value: number; label: string; tone?: 'danger' | 'warning' }) {
  return (
    <Box border radius="md" padding="sm" gap="xs" background={props.tone && props.value ? props.tone : 'card'}>
      <Heading level={2}>{String(props.value)}</Heading>
      <Text size="xs" muted>
        {props.label}
      </Text>
    </Box>
  )
}

function ItemStatus(props: { item: Item }) {
  const { item } = props
  return (
    <Row gap="xs" wrap>
      {item.draft ? <Badge>Draft</Badge> : null}
      {item.review === 'approved' ? <Badge tone="success">Approved</Badge> : null}
      {item.review === 'changes' ? <Badge tone="danger">Changes requested</Badge> : null}
      {item.review === 'required' && !item.draft ? <Badge tone="warning">Needs review</Badge> : null}
      {item.checks === 'success' ? <Badge tone="success">Checks pass</Badge> : null}
      {item.checks === 'failure' ? <Badge tone="danger">Checks fail</Badge> : null}
      {item.checks === 'pending' ? <Badge tone="warning">Checks running</Badge> : null}
      {item.labels.slice(0, 2).map((label) => (
        <Badge key={label}>{label}</Badge>
      ))}
      <RelativeTime at={item.updatedAt} muted />
    </Row>
  )
}

function ItemList(props: { label: string; items: Item[] }) {
  if (!props.items.length) return null
  return (
    <Stack gap="xs">
      <Text size="xs" weight="semibold" muted>
        {props.label} · {props.items.length}
      </Text>
      <List label={props.label}>
        {props.items.map((item) => (
          <ListItem
            key={item.url}
            icon={item.kind === 'pr' ? 'branch' : needsAttention(item) ? 'warning' : 'info'}
            title={item.title}
            description={`#${item.number} by ${item.author}${item.comments ? ` · ${plural(item.comments, 'comment')}` : ''}`}
            onPress={() => shell.openExternal(item.url)}
          >
            <ItemStatus item={item} />
          </ListItem>
        ))}
      </List>
    </Stack>
  )
}

function RepoCard(props: { repo: Repo; open: boolean }) {
  const { repo, open } = props
  const [owner, name] = repo.name.split('/')
  const attention = repo.prs.filter(needsAttention).length
  return (
    <Box border={open ? 'accent' : true} radius="md" background="card">
      <List label={repo.name}>
        <ListItem
          icon={open ? 'collapse' : 'expand'}
          title={name}
          description={owner}
          current={open}
          onPress={() => toggle(repo.name)}
        >
          <Row gap="xs">
            {repo.prs.length ? <Badge tone="accent">{plural(repo.prs.length, 'PR')}</Badge> : null}
            {repo.issues.length ? <Badge>{plural(repo.issues.length, 'issue')}</Badge> : null}
            {attention ? <Badge tone="danger">{`${attention} need attention`}</Badge> : null}
          </Row>
        </ListItem>
      </List>
      {open ? (
        <Box paddingX="sm" paddingY="sm" gap="md">
          <ItemList label="Pull requests" items={repo.prs} />
          <ItemList label="Issues" items={repo.issues} />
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

// ── Panel ────────────────────────────────────────────────────────────────

export default function Panel() {
  const data = read(snapshot)
  const busy = read(loading)
  const failure = read(error)
  const q = read(filter).trim()
  const open = read(expanded)

  const hiddenNames = read(hidden)
  const visible = data ? { ...data, repos: data.repos.filter((r) => !hiddenNames.includes(r.name)) } : null
  const hiddenRepos = data ? data.repos.filter((r) => hiddenNames.includes(r.name)) : []
  const repos = visible ? visible.repos.map((r) => matches(r, q)).filter((r): r is Repo => r !== null) : []
  const prCount = visible ? visible.repos.reduce((n, r) => n + r.prs.length, 0) : 0
  const issueCount = visible ? visible.repos.reduce((n, r) => n + r.issues.length, 0) : 0
  const attention = visible ? visible.repos.reduce((n, r) => n + r.prs.filter(needsAttention).length, 0) : 0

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

      <Select label="Show" labelHidden value={read(scope)} options={SCOPES} onChange={changeScope} />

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
          <Grid minItemWidth="xs" gap="sm">
            <Skeleton shape="block" />
            <Skeleton shape="block" />
            <Skeleton shape="block" />
          </Grid>
          <Skeleton shape="text" lines={6} label="Loading from GitHub" />
        </Stack>
      ) : null}

      {data ? (
        <Grid minItemWidth="xs" gap="sm">
          <Stat value={prCount} label="Pull requests" />
          <Stat value={issueCount} label="Issues" />
          <Stat value={visible!.repos.length} label="Repos" />
          <Stat value={attention} label="Need attention" tone="danger" />
        </Grid>
      ) : null}

      {visible && visible.repos.length ? (
        <Input label="Filter" labelHidden type="search" placeholder="Filter repos, titles or #number" value={read(filter)} onChange={(v) => set(filter, v)} />
      ) : null}

      {visible && !visible.repos.length ? (
        <EmptyState icon="check" title="All clear" description="Nothing open matches this view." />
      ) : null}

      {visible && visible.repos.length && !repos.length ? (
        <EmptyState icon="search" title="No matches" description={`Nothing matches “${q}”.`}>
          <Button variant="ghost" onPress={() => set(filter, '')}>
            Clear filter
          </Button>
        </EmptyState>
      ) : null}

      <Stack gap="sm">
        {repos.map((repo) => (
          <RepoCard key={repo.name} repo={repo} open={q !== '' || open.includes(repo.name)} />
        ))}
      </Stack>

      {hiddenRepos.length ? (
        <Collapsible title={`Hidden repos · ${hiddenRepos.length}`} description="Not counted in totals or the status bar">
          <List label="Hidden repos">
            {hiddenRepos.map((repo) => (
              <ListItem
                key={repo.name}
                icon="add"
                title={repo.name}
                description={`${plural(repo.prs.length, 'PR')} · ${plural(repo.issues.length, 'issue')} · click to show again`}
                onPress={() => setHidden(repo.name, false)}
              />
            ))}
          </List>
        </Collapsible>
      ) : null}

      {data?.truncated ? (
        <Text size="xs" muted>
          Showing the 300 most recently updated items.
        </Text>
      ) : null}
    </Stack>
  )
}
