import path from "node:path"
import { afterEach, vi } from "vitest"
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus"
import { initDatabase, type InitializedDatabase } from "../../db"
import {
  CollectionRepository,
  EnvironmentRepository,
  NodePresetRepository,
  WorkflowRepository,
  WorkspaceGitRepository,
  WorkspaceRepository,
} from "../../repositories"
import { GitSyncService, type GitSyncGit, type GitSyncRepositories, type GitSyncServiceOptions } from "../git_sync_service"
import type { GitService } from "../git_service"
import { anonymousService, makeSandbox, type GitSandbox } from "./git_test_utils"

export interface Harness {
  readonly db: InitializedDatabase
  readonly sandbox: GitSandbox
  readonly repositories: GitSyncRepositories
  /** Replaced by {@link Harness.restart}. */
  sync: GitSyncService
  readonly git: GitService
  readonly cloneRoot: string
  readonly workspaceId: string
  /** The workspace's clone. */
  readonly dir: string
  /** Quit the service and start another over this database and clone, as the app restarting does: one that has read nothing from git yet. */
  readonly restart: () => Promise<void>
}

const harnesses: Harness[] = []

afterEach(async () => {
  vi.useRealTimers()
  for (const harness of harnesses.splice(0)) {
    await harness.sync.dispose()
    harness.db.close()
  }
})

export interface HarnessOptions {
  readonly startMode?: GitSyncServiceOptions["startMode"]
  /** Interpose on the git the service drives. */
  readonly wrap?: (git: GitService) => GitSyncGit
  /** A git whose configuration names no author, as on a machine where nobody ran `git config --global user.name`. */
  readonly anonymous?: boolean
  /** Told every status the service announces. */
  readonly onStatusChanged?: (status: WorkspaceGitStatus) => void
  /** How long `dispose` waits for a running cycle or open; a test that holds one passes a small value. */
  readonly disposeWaitMs?: number
  /** A bound account's token, as `HostCliService.token` would give it. */
  readonly credentials?: GitSyncServiceOptions["credentials"]
  /** Told every workspace an import committed. */
  readonly onImported?: (workspaceId: string) => void
  /** Told every workspace an open created. */
  readonly onOpened?: (workspaceId: string) => void
  /** Why the workspace's records may not be replaced now, or null. */
  readonly busyWith?: GitSyncServiceOptions["busyWith"]
  /** Writes the workspace's delayed edits, before its records are replaced. */
  readonly settleEdits?: GitSyncServiceOptions["settleEdits"]
  /** Where trees are serialized; the calling thread unless a test holds it. */
  readonly treeWork?: GitSyncServiceOptions["treeWork"]
}

/** A database whose repositories report their writes to a sync service over real git in a temporary root. */
export function openHarness(options: HarnessOptions = {}): Harness {
  const sandbox = makeSandbox()
  const git = options.anonymous === true ? anonymousService(sandbox) : sandbox.service
  const db = initDatabase({ databasePath: ":memory:" })
  let sync: GitSyncService | undefined
  const note = (workspaceId: string): void => sync?.workspaceChanged(workspaceId)
  const repositories: GitSyncRepositories = {
    workspaces: new WorkspaceRepository(db.kvStore, note),
    collections: new CollectionRepository(db.kvStore, note),
    workflows: new WorkflowRepository(db.kvStore, (event) => sync?.workflowChanged(event)),
    environments: new EnvironmentRepository(db.kvStore, note),
    presets: new NodePresetRepository(db.kvStore, note),
    workspaceGit: new WorkspaceGitRepository(db.kvStore),
  }
  const workspaceId = repositories.workspaces.create({ name: "Acme QA", slug: "acme-qa" }).workspaceId
  const cloneRoot = path.join(sandbox.root, "clones")
  const start = (): GitSyncService =>
    new GitSyncService({
      startMode: options.startMode,
      cloneRoot,
      git: options.wrap?.(git) ?? git,
      repositories,
      onStatusChanged: options.onStatusChanged,
      disposeWaitMs: options.disposeWaitMs,
      credentials: options.credentials,
      onImported: options.onImported,
      onOpened: options.onOpened,
      busyWith: options.busyWith,
      settleEdits: options.settleEdits,
      treeWork: options.treeWork,
    })
  sync = start()
  const harness: Harness = {
    db,
    sandbox,
    repositories,
    sync,
    git,
    cloneRoot,
    workspaceId,
    dir: path.join(cloneRoot, workspaceId),
    restart: async () => {
      await harness.sync.dispose()
      sync = start()
      harness.sync = sync
    },
  }
  harnesses.push(harness)
  return harness
}

/** The real git, call for call: a base for a test that replaces one method. */
export function passthrough(git: GitService): GitSyncGit {
  return {
    init: git.init.bind(git),
    clone: git.clone.bind(git),
    setIdentity: git.setIdentity.bind(git),
    add: git.add.bind(git),
    status: git.status.bind(git),
    commit: git.commit.bind(git),
    log: git.log.bind(git),
    lsTree: git.lsTree.bind(git),
    listIndex: git.listIndex.bind(git),
    ignoreRules: git.ignoreRules.bind(git),
    listTree: git.listTree.bind(git),
    readBlobs: git.readBlobs.bind(git),
    clean: git.clean.bind(git),
    fetch: git.fetch.bind(git),
    push: git.push.bind(git),
    remoteAdd: git.remoteAdd.bind(git),
    remoteSetUrl: git.remoteSetUrl.bind(git),
    remoteRemove: git.remoteRemove.bind(git),
    remoteUrls: git.remoteUrls.bind(git),
    resolvedUrl: git.resolvedUrl.bind(git),
    revParse: git.revParse.bind(git),
    mergeBase: git.mergeBase.bind(git),
    mergeFastForward: git.mergeFastForward.bind(git),
    mergeNoCommit: git.mergeNoCommit.bind(git),
    mergeAbort: git.mergeAbort.bind(git),
    show: git.show.bind(git),
    readTreeFiles: git.readTreeFiles.bind(git),
    resetHard: git.resetHard.bind(git),
    countAheadBehind: git.countAheadBehind.bind(git),
    countUnpushed: git.countUnpushed.bind(git),
    firstRemoteRef: git.firstRemoteRef.bind(git),
    listRemoteHeads: git.listRemoteHeads.bind(git),
    branches: git.branches.bind(git),
    refTips: git.refTips.bind(git),
    deleteBranch: git.deleteBranch.bind(git),
    remoteDefaultBranch: git.remoteDefaultBranch.bind(git),
    commitTree: git.commitTree.bind(git),
    pushRef: git.pushRef.bind(git),
    countMissing: git.countMissing.bind(git),
    firstParentLine: git.firstParentLine.bind(git),
    checkout: git.checkout.bind(git),
    checkoutBlob: git.checkoutBlob.bind(git),
    removeFromIndex: git.removeFromIndex.bind(git),
    writeTree: git.writeTree.bind(git),
  }
}

export async function subjects(harness: Harness): Promise<string[]> {
  return (await harness.git.log(harness.dir)).map((entry) => entry.subject)
}
