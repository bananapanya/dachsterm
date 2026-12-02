import { exampleCommand } from './commandPlaceholders';
import { onLocaleChange, tr } from '../../lib/i18n';
export type GuideProgram = 'vi' | 'vim' | 'less' | 'tail' | 'cat';
export function programMetadata(value: string): GuideProgram | null | undefined {
  if (value === 'DachsTerm;end') return null;
  const match = /^DachsTerm;program;(vi|vim|less|tail|cat)$/.exec(value);
  return match ? (match[1] as GuideProgram) : undefined;
}
export type CommandExample = { group: string; title: string; command: string; note?: string };
export const commands: CommandExample[] = [
  {
    get group() {
      return tr('terminal.guideData.fileFolder');
    },
    get title() {
      return tr('terminal.guideData.currentPath');
    },
    command: 'pwd',
  },
  {
    get group() {
      return tr('terminal.guideData.fileFolder');
    },
    get title() {
      return tr('terminal.guideData.listWithHiddenFilesIncluded');
    },
    command: 'ls -lah',
  },
  {
    get group() {
      return tr('terminal.guideData.fileFolder');
    },
    get title() {
      return tr('terminal.guideData.moveFolder');
    },
    get command() {
      return exampleCommand("cd -- '{path}'");
    },
  },
  {
    get group() {
      return tr('terminal.guideData.fileFolder');
    },
    get title() {
      return tr('terminal.guideData.createFolder');
    },
    get command() {
      return exampleCommand("mkdir -p -- '{path}'");
    },
  },
  {
    get group() {
      return tr('terminal.guideData.fileFolder');
    },
    get title() {
      return tr('terminal.guideData.copyFileOverwriteConfirmation');
    },
    get command() {
      return exampleCommand("cp -i -- '{source}' '{destination}'");
    },
  },
  {
    get group() {
      return tr('terminal.guideData.fileFolder');
    },
    get title() {
      return tr('terminal.guideData.moveFileOverwriteConfirmation');
    },
    get command() {
      return exampleCommand("mv -i -- '{source}' '{destination}'");
    },
  },
  {
    get group() {
      return tr('terminal.guideData.fileFolder');
    },
    get title() {
      return tr('terminal.guideData.findFileByName');
    },
    get command() {
      return exampleCommand("find . -type f -name '*{filename}*'");
    },
    get note() {
      return tr('terminal.guideData.searchesOnlyWithinTheCurrent');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.fileFolder');
    },
    get title() {
      return tr('terminal.guideData.caseInsensitiveFileNameSearch');
    },
    get command() {
      return exampleCommand("find . -type f -iname '*{filename}*'");
    },
    get note() {
      return tr('terminal.guideData.gnuFindBasedSearchesOnly');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.fileFolder');
    },
    get title() {
      return tr('terminal.guideData.executableFileLocation');
    },
    get command() {
      return exampleCommand('command -v {program}');
    },
    get note() {
      return tr('terminal.guideData.searchesInPathNoOutput');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.fileFolder');
    },
    get title() {
      return tr('terminal.guideData.locationsOfRelatedBinariesAnd');
    },
    get command() {
      return exampleCommand('whereis {program}');
    },
    get note() {
      return tr('terminal.guideData.basedOnLinuxWhereisSearches');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.fileFolder');
    },
    get title() {
      return tr('terminal.guideData.actualPathOfALink');
    },
    get command() {
      return exampleCommand("readlink -f -- '{path}'");
    },
    get note() {
      return tr('terminal.guideData.basedOnGnuCoreutilsOptions');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.contentsLogs');
    },
    get title() {
      return tr('terminal.guideData.printEntireFile');
    },
    get command() {
      return exampleCommand("cat -- '{filename}'");
    },
    get note() {
      return tr('terminal.guideData.exitAfterPrintingForLarge');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.contentsLogs');
    },
    get title() {
      return tr('terminal.guideData.pageByPageNavigation');
    },
    get command() {
      return exampleCommand("less -- '{filename}'");
    },
    get note() {
      return tr('terminal.guideData.searchWithSearchTermAnd');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.contentsLogs');
    },
    get title() {
      return tr('terminal.guideData.last100Lines');
    },
    get command() {
      return exampleCommand("tail -n 100 -- '{filename}'");
    },
  },
  {
    get group() {
      return tr('terminal.guideData.contentsLogs');
    },
    get title() {
      return tr('terminal.guideData.realTimeViewing');
    },
    get command() {
      return exampleCommand("tail -f -- '{filename}'");
    },
    get note() {
      return tr('terminal.guideData.pressCtrlCToExit');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.contentsLogs');
    },
    get title() {
      return tr('terminal.guideData.followLogRotation');
    },
    get command() {
      return exampleCommand("tail -F -- '{filename}'");
    },
    get note() {
      return tr('terminal.guideData.basedOnGnuTailRetry');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.diskUsageMemory');
    },
    get title() {
      return tr('terminal.guideData.availableDiskSpace');
    },
    command: 'df -h',
  },
  {
    get group() {
      return tr('terminal.guideData.diskUsageMemory');
    },
    get title() {
      return tr('terminal.guideData.folderUsage');
    },
    get command() {
      return exampleCommand("du -sh -- '{path}'");
    },
  },
  {
    get group() {
      return tr('terminal.guideData.diskUsageMemory');
    },
    get title() {
      return tr('terminal.guideData.memoryStatus');
    },
    command: 'free -h',
    get note() {
      return tr('terminal.guideData.basedOnLinuxProcps');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.diskUsageMemory');
    },
    get title() {
      return tr('terminal.guideData.uptimeAndLoadAverage');
    },
    command: 'uptime',
  },
  {
    get group() {
      return tr('terminal.guideData.processes');
    },
    get title() {
      return tr('terminal.guideData.processList');
    },
    command: 'ps aux',
    get note() {
      return tr('terminal.guideData.beCautiousCommandArgumentsMay');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.processes');
    },
    get title() {
      return tr('terminal.guideData.realTimeProcess');
    },
    command: 'top',
    get note() {
      return tr('terminal.guideData.qToQuitTopUses');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.processes');
    },
    get title() {
      return tr('terminal.guideData.findProcessName');
    },
    get command() {
      return exampleCommand("pgrep -a -x -- '{program}'");
    },
    get note() {
      return tr('terminal.guideData.basedOnLinuxProcpsX');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.network');
    },
    get title() {
      return tr('terminal.guideData.interfaceAddress');
    },
    command: 'ip -brief address',
    get note() {
      return tr('terminal.guideData.basedOnLinuxIproute2');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.network');
    },
    get title() {
      return tr('terminal.guideData.openTcpUdpPorts');
    },
    command: 'ss -lntu',
    get note() {
      return tr('terminal.guideData.basedOnLinuxIproute2');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.network');
    },
    get title() {
      return tr('terminal.guideData.connectionCheck4Times');
    },
    get command() {
      return exampleCommand('ping -c 4 {host}');
    },
    get note() {
      return tr('terminal.guideData.basedOnLinuxMayNot');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.logFilter');
    },
    get title() {
      return tr('terminal.guideData.containsSpecificTextCatOutput');
    },
    get command() {
      return exampleCommand("cat -- '{filename}' | grep -F -- '{searchTerm}'");
    },
    get note() {
      return tr('terminal.guideData.aSingleFileCanBe');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.logFilter');
    },
    get title() {
      return tr('terminal.guideData.excludeSpecificText');
    },
    get command() {
      return exampleCommand("grep -F -v -- '{excludedTerm}' '{filename}'");
    },
  },
  {
    get group() {
      return tr('terminal.guideData.logFilter');
    },
    get title() {
      return tr('terminal.guideData.containsOneOfTwoTerms');
    },
    get command() {
      return exampleCommand("grep -F -e '{pattern1}' -e '{pattern2}' -- '{filename}'");
    },
    get note() {
      return tr('terminal.guideData.usingEMultipleTimesShows');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.logFilter');
    },
    get title() {
      return tr('terminal.guideData.containsBothTermsAnd');
    },
    get command() {
      return exampleCommand("grep -F -- '{pattern1}' '{filename}' | grep -F -- '{pattern2}'");
    },
    get note() {
      return tr('terminal.guideData.applyTheFirstFilterResult');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.logFilter');
    },
    get title() {
      return tr('terminal.guideData.linesBeforeAndAfterMatching');
    },
    get command() {
      return exampleCommand("grep -F -C 3 -- '{searchTerm}' '{filename}'");
    },
    get note() {
      return tr('terminal.guideData.basedOnGnuGrepSurrounding');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.logFilter');
    },
    get title() {
      return tr('terminal.guideData.realTimeInclusionFilter');
    },
    get command() {
      return exampleCommand("tail -f -- '{filename}' | grep --line-buffered -F -- '{searchTerm}'");
    },
    get note() {
      return tr('terminal.guideData.gnuGrepBasedLineBy');
    },
  },
  {
    get group() {
      return tr('terminal.guideData.logFilter');
    },
    get title() {
      return tr('terminal.guideData.realTimeBothPhrasesAnd');
    },
    get command() {
      return exampleCommand(
        "tail -F -- '{filename}' | grep --line-buffered -F -- '{pattern1}' | grep --line-buffered -F -- '{pattern2}'",
      );
    },
    get note() {
      return tr('terminal.guideData.gnuTailGrepBasedApplies');
    },
  },
  // Git: reading only. Writing to a repository is the user's own typed command.
  {
    group: 'Git',
    get title() {
      return tr('terminal.guideData.changeStatus');
    },
    command: 'git status',
  },
  {
    group: 'Git',
    get title() {
      return tr('terminal.guideData.changedFilesAndLines');
    },
    command: 'git diff --stat',
  },
  {
    group: 'Git',
    get title() {
      return tr('terminal.guideData.recentCommitGraph');
    },
    command: 'git log --oneline --graph -20',
    get note() {
      return tr('terminal.guideData.omitting20ShowsFullHistory');
    },
  },
  {
    group: 'Git',
    get title() {
      return tr('terminal.guideData.branchAndUpstream');
    },
    command: 'git branch -vv',
    get note() {
      return tr('terminal.guideData.showsBothLeadingAndLagging');
    },
  },
  {
    group: 'Git',
    get title() {
      return tr('terminal.guideData.savedChangesStashList');
    },
    command: 'git stash list',
  },
  {
    group: 'Git',
    get title() {
      return tr('terminal.guideData.worktreeList');
    },
    command: 'git worktree list',
  },
  {
    group: 'Git',
    get title() {
      return tr('terminal.guideData.headMovementHistory');
    },
    command: 'git reflog -20',
    get note() {
      return tr('terminal.guideData.usedToFindRevertedCommits');
    },
  },
];
function buildGuideKeys(): Record<GuideProgram, [string, string][]> {
  return {
    vi: [
      [tr('terminal.guideData.commandMode'), 'Esc'],
      [tr('terminal.guideData.inputMode'), 'i'],
      [tr('terminal.guideData.navigation'), tr('terminal.guideData.arrowKeysHJK')],
      [tr('terminal.guideData.nextPreviousPage'), 'Ctrl+f / Ctrl+b'],
      [tr('terminal.guideData.firstLastLine'), '1G / G'],
      [tr('terminal.guideData.search'), tr('terminal.guideData.searchTermEnter')],
      [tr('terminal.guideData.nextPreviousSearch'), 'n / N'],
      [tr('common.save'), ':w + Enter'],
      [tr('terminal.guideData.disconnect'), ':q + Enter'],
      [tr('terminal.guideData.saveAndExit'), ':wq + Enter'],
      [tr('terminal.guideData.discardChangesAndExit'), ':q! + Enter'],
    ],
    vim: [
      [tr('terminal.guideData.commandMode'), 'Esc'],
      [tr('terminal.guideData.inputMode'), 'i'],
      [tr('terminal.guideData.navigation'), tr('terminal.guideData.arrowKeysHJK')],
      [tr('terminal.guideData.nextPreviousPage'), 'Ctrl+f / Ctrl+b'],
      [tr('terminal.guideData.firstLastLine'), 'gg / G'],
      [tr('terminal.guideData.search'), tr('terminal.guideData.searchTermEnter')],
      [tr('terminal.guideData.nextPreviousSearch'), 'n / N'],
      [tr('common.save'), ':w + Enter'],
      [tr('terminal.guideData.disconnect'), ':q + Enter'],
      [tr('terminal.guideData.saveAndExit'), ':wq + Enter'],
      [tr('terminal.guideData.discardChangesAndExit'), ':q! + Enter'],
    ],
    less: [
      [tr('terminal.guideData.nextPreviousPage'), 'Space / b'],
      [tr('terminal.guideData.firstLast'), 'g / G'],
      [tr('terminal.guideData.search'), tr('terminal.guideData.searchTermEnter')],
      [tr('terminal.guideData.nextPreviousSearch'), 'n / N'],
      [tr('terminal.guideData.disconnect'), 'q'],
    ],
    tail: [
      [tr('terminal.guideData.disableRealTimeView'), 'Ctrl+C'],
      [
        tr('terminal.guideData.previousOutputView'),
        tr('terminal.guideData.terminalScrollbackWheelScrollbar'),
      ],
    ],
    cat: [
      [tr('terminal.guideData.outputComplete'), tr('terminal.guideData.autoTerminate')],
      [tr('terminal.guideData.exploreLargeContent'), exampleCommand('less {filename}')],
      [
        tr('terminal.guideData.previousOutputView'),
        tr('terminal.guideData.terminalScrollbackWheelScrollbar'),
      ],
    ],
  };
}
export let guideKeys = buildGuideKeys();
onLocaleChange(() => {
  guideKeys = buildGuideKeys();
});
