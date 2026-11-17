// Azure DevOps Pull Request types

// Policy evaluation types (PR checks / build validation)
export interface AzureDevOpsPolicyEvaluation {
  evaluationId: string;
  status:
    | 'approved'
    | 'rejected'
    | 'running'
    | 'queued'
    | 'notApplicable'
    | 'broken';
  isBlocking: boolean;
  configuration: {
    id: number;
    isEnabled: boolean;
    isBlocking: boolean;
    type: {
      id: string;
      displayName: string;
    };
    settings: {
      buildDefinitionId?: number;
      displayName?: string;
      minimumApproverCount?: number;
      // "Limit merge types" policy flags. Declared explicitly because the
      // index signature below types them as `unknown`, which still allows a
      // truthiness test — so a typo'd key would silently read as "not
      // allowed", collapse the allow-list to empty, and make
      // `getAllowedMergeStrategies` fail open to all four strategies.
      allowNoFastForward?: boolean;
      allowSquash?: boolean;
      allowRebase?: boolean;
      allowRebaseMerge?: boolean;
      [key: string]: unknown;
    };
  };
  context?: {
    buildId?: number;
    buildDefinitionId?: number;
    isExpired?: boolean;
  };
}

export type ReviewerVoteStatus =
  | 'approved'
  | 'approved-with-suggestions'
  | 'waiting'
  | 'rejected'
  | 'none';

export interface AzureDevOpsPullRequest {
  id: number;
  title: string;
  status: 'active' | 'completed' | 'abandoned';
  isDraft: boolean;
  createdBy: {
    id: string;
    displayName: string;
    uniqueName: string;
    imageUrl?: string;
  };
  creationDate: string;
  sourceRefName: string; // refs/heads/feature-branch
  targetRefName: string; // refs/heads/main
  url: string; // Web URL to PR
  mergeStatus?: 'succeeded' | 'conflicts' | 'failure' | 'notSet';
  reviewers: Array<{
    id: string;
    displayName: string;
    uniqueName: string;
    imageUrl?: string;
    voteStatus: ReviewerVoteStatus;
    isContainer?: boolean; // true if this is a group, false/undefined if user
  }>;
}

export interface AzureDevOpsPullRequestDetails extends AzureDevOpsPullRequest {
  description: string;
  autoCompleteSetBy?: {
    displayName: string;
    id: string;
  };
  completionOptions?: {
    // Optional on purpose: Azure returns `completionOptions` as soon as *any*
    // option is set (delete source branch, commit message, work-item
    // transition), with `mergeStrategy` absent until a strategy is actually
    // chosen. Defaulting it here used to bake `noFastForward` into PRs in
    // squash-only repos, so arming auto-complete failed with Azure's
    // "Merge strategy is not alowed by policy" (its typo, kept verbatim so
    // searching the error lands here).
    mergeStrategy?: 'noFastForward' | 'squash' | 'rebase' | 'rebaseMerge';
    deleteSourceBranch: boolean;
    transitionWorkItems: boolean;
    mergeCommitMessage?: string;
    autoCompleteIgnoreConfigIds?: number[];
  };
}

export interface AzureDevOpsPullRequestTag {
  id?: string;
  name: string;
}

export interface AzureDevOpsCommit {
  commitId: string;
  author: {
    name: string;
    email: string;
    date: string;
  };
  comment: string;
  url: string;
}

/**
 * How far the PR source branch has drifted from its target branch.
 * `behindCount` is the number of commits on the target branch that the
 * source branch does not have yet.
 */
export interface AzureDevOpsBranchDivergence {
  aheadCount: number;
  behindCount: number;
}

export interface AzureDevOpsFileChange {
  path: string;
  changeType: 'add' | 'edit' | 'delete' | 'rename';
  originalPath?: string; // For renames
}

export interface AzureDevOpsIdentity {
  id: string;
  displayName: string;
  uniqueName?: string;
}

export interface AzureDevOpsComment {
  id: number;
  parentCommentId?: number;
  content: string;
  commentType: 'text' | 'codeChange' | 'system' | 'unknown';
  author: {
    id?: string;
    displayName: string;
    uniqueName: string;
    imageUrl?: string;
  };
  usersLiked: Array<{
    id?: string;
    displayName: string;
    uniqueName?: string;
    imageUrl?: string;
  }>;
  publishedDate: string;
  lastUpdatedDate: string;
}

export interface AzureDevOpsCommentThread {
  id: number;
  status:
    | 'active'
    | 'fixed'
    | 'wontFix'
    | 'closed'
    | 'byDesign'
    | 'pending'
    | 'unknown';
  threadContext?: {
    filePath: string;
    leftFileStart?: { line: number };
    leftFileEnd?: { line: number };
    rightFileStart?: { line: number };
    rightFileEnd?: { line: number };
    originalCommitId?: string;
  };
  comments: AzureDevOpsComment[];
  isDeleted: boolean;
}
