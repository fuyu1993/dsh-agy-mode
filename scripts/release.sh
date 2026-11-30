#!/usr/bin/env bash
#
# 发布一个版本：推送 → tag → Release → npm。
# Release a version: push, tag, GitHub Release, npm.
#
# 规则（见 CONTRIBUTING.md）：提交推送后必须依次完成打 tag、建 Release、发布
# 到 npm，四处指向同一个提交。本脚本把顺序固定下来，任一步失败即停，不留下
# 「推了但没发」的半成品。
#
# The rule (see CONTRIBUTING.md): a pushed commit is followed by a tag, a GitHub
# Release and an npm publish, all naming one commit. This script fixes the order
# and stops on the first failure rather than leaving a half-published version.
#
# 用法 / Usage:
#   scripts/release.sh --notes FILE    # 用指定文件作为 Release 正文（必填）
#   scripts/release.sh --notes FILE --title TEXT   # 指定 Release 标题
#   scripts/release.sh --notes FILE --otp 123456   # 2FA 账号发布 npm 用
#   scripts/release.sh --notes FILE --dry-run      # 只检查，不发布
#
# 标题缺省为 tag 名；建议用双语形式，与 CONTRIBUTING.md 的约定一致。
# The title defaults to the tag name; the bilingual form CONTRIBUTING.md shows is
# preferred when you pass one.
#
# 前置 / Requires: clean tree, gh authenticated, npm authenticated for
# registry.npmjs.org, and the version not yet published.

set -euo pipefail

cd "$(dirname "$0")/.."

REGISTRY='https://registry.npmjs.org/'
DRY_RUN=0
NOTES=''
TITLE=''
OTP=''

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --notes)
      [ $# -ge 2 ] || { echo 'release: --notes needs a file' >&2; exit 2; }
      NOTES="$2"; shift 2 ;;
    --title)
      [ $# -ge 2 ] || { echo 'release: --title needs text' >&2; exit 2; }
      TITLE="$2"; shift 2 ;;
    --otp)
      # Accepted and ignored: npm is published by the tag-triggered workflow, so a
      # local one-time password has nothing to unlock. Keeping the flag means an old
      # invocation fails loudly later rather than at argument parsing.
      [ $# -ge 2 ] || { echo 'release: --otp needs a code' >&2; exit 2; }
      OTP="$2"; shift 2
      echo 'release: note — --otp is no longer used; npm is published by CI' >&2 ;;
    -h|--help) awk 'NR>1 && /^#/ {sub(/^# ?/,""); print; next} NR>1 {exit}' "$0"; exit 0 ;;
    *) echo "release: unknown argument: $1" >&2; exit 2 ;;
  esac
done

say() { printf '\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\033[31mrelease: %s\033[0m\n' "$*" >&2; exit 1; }
step() { say "→ $*"; }

# 读某个提交里 package.json 声明的版本；读不到时输出空串，交给调用方判断。
# 两处一致性地校验都用它，避免把同一段 JSON 解析写两遍。
# The version a commit's package.json declares, or empty when it cannot be read;
# the caller decides what that means. Both consistency checks share it so the JSON
# parsing is written once.
commit_version() {
  git show "$1:package.json" 2>/dev/null \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(String(JSON.parse(s).version))}catch{process.stdout.write("")}})'
}

# --- 版本 / version ---------------------------------------------------------

VERSION=$(node -p "require('./package.json').version")
TAG="v$VERSION"
# The workflow publishes this package; the script only waits for it to appear.
PACKAGE=$(node -p "require('./package.json').name")
# Long enough for a queued runner to finish, short enough that a broken workflow
# does not hang a release indefinitely.
PUBLISH_TIMEOUT=${PUBLISH_TIMEOUT:-600}
[ -n "$VERSION" ] || fail 'package.json has no version'

step "version $VERSION (tag $TAG)"

# tag 名必须与将要被标记的那个提交里的版本一致。
#
# 手工发布时最易犯的错：改了代码、忘了提 package.json 的版本，就直接
# `git tag -a vX.Y.Z`。tag 于是指向一个仍声明旧版本的提交，别人 checkout 该 tag
# 得到的 package.json 与版本号不符——我在 0.4.7 与 0.4.8 上各犯过一次。脚本本来
# 就从 package.json 推导 tag，所以这里额外确认「当前 HEAD」与「即将打 tag 的提交」
# 是同一棵树，并且其中声明的版本正是要发布的版本。
#
# The tag name must agree with the version declared by the very commit it will
# point at. The easy human mistake is to change code, forget to bump
# `package.json`, and run `git tag -a vX.Y.Z` anyway: the tag then names a commit
# whose manifest still declares the previous version, so a checkout of that tag
# disagrees with its own name. Both 0.4.7 and 0.4.8 were tagged that way once.
# The script derives the tag from `package.json`, so what this adds is the check
# that the commit about to be tagged is HEAD and declares the released version.
HEAD_VERSION=$(commit_version HEAD)
[ "$HEAD_VERSION" = "$VERSION" ] \
  || fail "the version in HEAD's package.json ($HEAD_VERSION) does not match $VERSION; commit the bump before tagging"

# --- 前置检查 / preconditions -----------------------------------------------

# 版本未被占用：已发布的版本不可覆盖，早失败好过推送后才发现。
if npm view "dsh-agy-mode@$VERSION" version --registry "$REGISTRY" >/dev/null 2>&1; then
  fail "dsh-agy-mode@$VERSION is already on the registry; bump the version first"
fi

# 工作区必须干净，否则打出的 tag 会指向一个不完整的提交。
[ -z "$(git status --porcelain --untracked-files=no)" ] \
  || fail 'working tree has uncommitted changes; commit them before releasing'

BRANCH=$(git rev-parse --abbrev-ref HEAD)
[ "$BRANCH" = 'main' ] || fail "not on main (on $BRANCH); releasing from another branch is not supported"

# tag 若已存在，说明这个版本已经打过，不能静默覆盖。
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  fail "tag $TAG already exists locally"
fi

# 认证先于推送：gh 或 npm 未登录时，早失败好过推了 main 和 tag 才发现，那会留下
# 一个本地 tag 挡住直接重跑。
# Auth before pushing: an unauthenticated gh or npm fails better here than after
# main and the tag are public, which would leave a local tag blocking a re-run.
step 'auth'
gh auth status >/dev/null 2>&1 || fail 'gh is not authenticated'
npm whoami --registry "$REGISTRY" >/dev/null 2>&1 \
  || fail "not authenticated for $REGISTRY (the default registry in ~/.npmrc is a mirror)"

# 远端 tag 同名也算冲突：覆盖已发布的 tag 会让别人拉到与本地不同的提交。
# A remote tag of the same name is a conflict too: overwriting a published tag
# makes others fetch a different commit than the local one.
if git ls-remote --tags origin "refs/tags/$TAG" | grep -q .; then
  fail "tag $TAG already exists on origin"
fi

step 'tests'
npm test >/tmp/dsh-agy-mode-test.log 2>&1 || { tail -20 /tmp/dsh-agy-mode-test.log >&2; fail 'tests failed'; }
grep -E '^# (tests|pass|fail)' /tmp/dsh-agy-mode-test.log >&2

if [ -n "$NOTES" ] && [ ! -f "$NOTES" ]; then
  fail "release notes file not found: $NOTES"
fi

# 正文必填：占位正文会让 Release 看起来像发布过，实际什么都没说明。规则要求
# 两段都完整，脚本不替作者编内容。
# The notes are mandatory: a placeholder body makes a Release look published
# while explaining nothing, and the rule asks for two complete sections.
[ -n "$NOTES" ] || fail 'pass --notes FILE; a Release body is required (see CONTRIBUTING.md)'

# 正文必须中英双语，缺任何一段都不发——这是仓库规则，不是建议。这条放在
# dry-run 之前，否则检查形同虚设。
# Both sections are mandatory, and this check runs before the dry-run so a
# preview cannot report success on notes the real run would reject.
grep -q '^## 中文' "$NOTES" || fail "release notes lack a '## 中文' section: $NOTES"
grep -q '^## English' "$NOTES" || fail "release notes lack a '## English' section: $NOTES"

if [ "$DRY_RUN" = 1 ]; then
  step 'packing (dry run)'
  npm pack --dry-run --registry "$REGISTRY" 2>&1 | tail -6 >&2
  say 'dry run: checks passed, nothing was pushed, tagged, released or published'
  exit 0
fi

# --- 1. 发布到 npm / publish -----------------------------------------------

# 发布分两段，因为 npm 现在由 GitHub Actions 用 Trusted Publishing（OIDC）发，
# 而它是被 tag 推送触发的。
#
# 于是顺序变成：推 main → 打 tag → 等 workflow 发布成功 → 建 Release。Release 放在
# 最后，是为了不让它先于包出现——这正是本脚本一直要避免的「GitHub 已发、npm 没有」。
# 若 workflow 失败，脚本在 gh release 之前退出，Registry 上不会有这个版本，重跑安全。
#
# Publishing now happens in GitHub Actions via Trusted Publishing (OIDC), which a
# tag push triggers. The order is therefore: push main, tag, wait for the workflow
# to publish, then create the Release — the Release comes last so it can never
# appear before the package, which is the "GitHub ahead of npm" state this script
# exists to prevent. If the workflow fails, the script exits before `gh release`,
# nothing is on the Registry, and a re-run is safe.
#
# --- 2. 推送 / push ---------------------------------------------------------

step 'push main'
git push origin main

# --- 3. 打 tag / tag --------------------------------------------------------

# annotated，而不是轻量 tag：它记录发布者与时间，且指向确切的提交。
git tag -a "$TAG" -m "$TAG" -m "由 scripts/release.sh 发布 / released by scripts/release.sh"
step "push $TAG"
git push origin "$TAG"

# --- 4. 等 workflow 发布 / wait for the publish workflow --------------------

step "wait for $REGISTRY to have $VERSION"

# 轮询而不是固定等待：workflow 从触发到可见版本通常一两分钟，但排队时间会波动。
# Poll rather than sleep a fixed time: the run usually takes a minute or two, but
# queueing time varies.
WAITED=0
until [ "$(npm view "$PACKAGE@$VERSION" version --registry "$REGISTRY" 2>/dev/null)" = "$VERSION" ]; do
  if [ "$WAITED" -ge "$PUBLISH_TIMEOUT" ]; then
    fail "npm never received $VERSION within ${PUBLISH_TIMEOUT}s. The tag is pushed, so check the Actions tab; re-running the workflow is safe (npm refuses a duplicate version)."
  fi
  sleep 10
  WAITED=$((WAITED + 10))
done
say "published $VERSION"

# --- 5. 建 Release / GitHub Release -----------------------------------------

[ -n "$TITLE" ] || TITLE="$TAG"
step "create release $TAG ($TITLE)"
gh release create "$TAG" --title "$TITLE" --notes-file "$NOTES" --verify-tag

# --- 6. 一致性校验 / verify -------------------------------------------------

step 'verify'
TAG_HEAD=$(git rev-parse "$TAG^{commit}")

# 打出来的 tag 必须指向一个声明该版本的提交。这是上一步的复核：推送之后再查一次，
# 因为中途可能有别的提交混进来。
# The tag must point at a commit that declares the version. This re-checks after
# the pushes, since something could have landed in between.
TAGGED_VERSION=$(commit_version "$TAG_HEAD")
[ "$TAGGED_VERSION" = "$VERSION" ] \
  || fail "tag $TAG points at a commit whose package.json declares $TAGGED_VERSION, not $VERSION"

REMOTE_HEAD=$(git rev-parse 'origin/main' 2>/dev/null || true)
[ "$REMOTE_HEAD" = "$TAG_HEAD" ] || fail "origin/main ($REMOTE_HEAD) and $TAG ($TAG_HEAD) disagree"

PUBLISHED_HEAD=$(npm view "dsh-agy-mode@$VERSION" gitHead --registry "$REGISTRY" 2>/dev/null | tr -d "'\"")
[ "$PUBLISHED_HEAD" = "$TAG_HEAD" ] \
  || fail "npm gitHead ($PUBLISHED_HEAD) and $TAG ($TAG_HEAD) disagree"

say "released $TAG ($TAG_HEAD) — git, tag, Release and npm all name the same commit"
