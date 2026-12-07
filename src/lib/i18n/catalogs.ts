import apiRunnerEn from './catalogs/apiRunner.en.json' with { type: 'json' };
import apiRunnerKo from './catalogs/apiRunner.ko.json' with { type: 'json' };
import apiLoadEn from './catalogs/apiLoad.en.json' with { type: 'json' };
import apiMeasureEn from './catalogs/apiMeasure.en.json' with { type: 'json' };
import apiMeasureKo from './catalogs/apiMeasure.ko.json' with { type: 'json' };
import apiMockEn from './catalogs/apiMock.en.json' with { type: 'json' };
import apiMockKo from './catalogs/apiMock.ko.json' with { type: 'json' };
import apiTcpEn from './catalogs/apiTcp.en.json' with { type: 'json' };
import apiTcpComposerEn from './catalogs/apiTcpComposer.en.json' with { type: 'json' };
import apiTcpComposerKo from './catalogs/apiTcpComposer.ko.json' with { type: 'json' };
import apiLoadKo from './catalogs/apiLoad.ko.json' with { type: 'json' };
import apiTcpKo from './catalogs/apiTcp.ko.json' with { type: 'json' };
import baseKo from './ko.json' with { type: 'json' };
import baseEn from './en.json' with { type: 'json' };
import apiKo from './catalogs/api.ko.json' with { type: 'json' };
import apiExchangeKo from './catalogs/apiExchange.ko.json' with { type: 'json' };
import apiExchangeEn from './catalogs/apiExchange.en.json' with { type: 'json' };
import apiEn from './catalogs/api.en.json' with { type: 'json' };
import apiRequestKo from './catalogs/apiRequest.ko.json' with { type: 'json' };
import checkEditorKo from './catalogs/checkEditor.ko.json' with { type: 'json' };
import checkEditorEn from './catalogs/checkEditor.en.json' with { type: 'json' };
import apiRequestEn from './catalogs/apiRequest.en.json' with { type: 'json' };
import apiVariablesKo from './catalogs/apiVariables.ko.json' with { type: 'json' };
import apiVariablesEn from './catalogs/apiVariables.en.json' with { type: 'json' };
import agentsKo from './catalogs/agents.ko.json' with { type: 'json' };
import agentsEn from './catalogs/agents.en.json' with { type: 'json' };
import agentMonitorKo from './catalogs/agentMonitor.ko.json' with { type: 'json' };
import agentMonitorEn from './catalogs/agentMonitor.en.json' with { type: 'json' };
import appKo from './catalogs/app.ko.json' with { type: 'json' };
import appEn from './catalogs/app.en.json' with { type: 'json' };
import chatKo from './catalogs/chat.ko.json' with { type: 'json' };
import chatEn from './catalogs/chat.en.json' with { type: 'json' };
import componentsKo from './catalogs/components.ko.json' with { type: 'json' };
import componentsEn from './catalogs/components.en.json' with { type: 'json' };
import editorKo from './catalogs/editor.ko.json' with { type: 'json' };
import editorEn from './catalogs/editor.en.json' with { type: 'json' };
import gamesKo from './catalogs/games.ko.json' with { type: 'json' };
import gamesEn from './catalogs/games.en.json' with { type: 'json' };
import gitKo from './catalogs/git.ko.json' with { type: 'json' };
import gitEn from './catalogs/git.en.json' with { type: 'json' };
import keyInstallKo from './catalogs/keyInstall.ko.json' with { type: 'json' };
import keyInstallEn from './catalogs/keyInstall.en.json' with { type: 'json' };
import kubeKo from './catalogs/kube.ko.json' with { type: 'json' };
import kubeEn from './catalogs/kube.en.json' with { type: 'json' };
import libKo from './catalogs/lib.ko.json' with { type: 'json' };
import libEn from './catalogs/lib.en.json' with { type: 'json' };
import monitoringKo from './catalogs/monitoring.ko.json' with { type: 'json' };
import monitoringEn from './catalogs/monitoring.en.json' with { type: 'json' };
import nativeKo from './catalogs/native.ko.json' with { type: 'json' };
import nativeEn from './catalogs/native.en.json' with { type: 'json' };
import searchKo from './catalogs/search.ko.json' with { type: 'json' };
import searchEn from './catalogs/search.en.json' with { type: 'json' };
import sessionsKo from './catalogs/sessions.ko.json' with { type: 'json' };
import sessionsEn from './catalogs/sessions.en.json' with { type: 'json' };
import settingsKo from './catalogs/settings.ko.json' with { type: 'json' };
import settingsEn from './catalogs/settings.en.json' with { type: 'json' };
import sftpKo from './catalogs/sftp.ko.json' with { type: 'json' };
import sftpEn from './catalogs/sftp.en.json' with { type: 'json' };
import terminalKo from './catalogs/terminal.ko.json' with { type: 'json' };
import terminalEn from './catalogs/terminal.en.json' with { type: 'json' };
import themesKo from './catalogs/themes.ko.json' with { type: 'json' };
import themesEn from './catalogs/themes.en.json' with { type: 'json' };
import toolsKo from './catalogs/tools.ko.json' with { type: 'json' };
import toolsEn from './catalogs/tools.en.json' with { type: 'json' };
import tunnelsKo from './catalogs/tunnels.ko.json' with { type: 'json' };
import tunnelsEn from './catalogs/tunnels.en.json' with { type: 'json' };
import updatesKo from './catalogs/updates.ko.json' with { type: 'json' };
import updatesEn from './catalogs/updates.en.json' with { type: 'json' };

export const ko = {
  ...baseKo,
  ...apiKo,
  ...apiLoadKo,
  ...apiMockKo,
  ...apiMeasureKo,
  ...apiTcpKo,
  ...apiTcpComposerKo,
  ...apiRunnerKo,
  ...apiExchangeKo,
  ...apiRequestKo,
  ...checkEditorKo,
  ...apiVariablesKo,
  ...agentsKo,
  ...agentMonitorKo,
  ...appKo,
  ...chatKo,
  ...componentsKo,
  ...editorKo,
  ...gamesKo,
  ...gitKo,
  ...keyInstallKo,
  ...kubeKo,
  ...libKo,
  ...monitoringKo,
  ...nativeKo,
  ...searchKo,
  ...sessionsKo,
  ...settingsKo,
  ...sftpKo,
  ...terminalKo,
  ...themesKo,
  ...toolsKo,
  ...tunnelsKo,
  ...updatesKo,
};
export const en = {
  ...baseEn,
  ...apiEn,
  ...apiLoadEn,
  ...apiMockEn,
  ...apiMeasureEn,
  ...apiTcpEn,
  ...apiTcpComposerEn,
  ...apiRunnerEn,
  ...apiExchangeEn,
  ...apiRequestEn,
  ...checkEditorEn,
  ...apiVariablesEn,
  ...agentsEn,
  ...agentMonitorEn,
  ...appEn,
  ...chatEn,
  ...componentsEn,
  ...editorEn,
  ...gamesEn,
  ...gitEn,
  ...keyInstallEn,
  ...kubeEn,
  ...libEn,
  ...monitoringEn,
  ...nativeEn,
  ...searchEn,
  ...sessionsEn,
  ...settingsEn,
  ...sftpEn,
  ...terminalEn,
  ...themesEn,
  ...toolsEn,
  ...tunnelsEn,
  ...updatesEn,
};
