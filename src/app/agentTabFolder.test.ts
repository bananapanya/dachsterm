import { describe, expect, it } from 'vitest';
import type { TerminalSession } from '../features/terminal/session';
import { agentFolderOf, folderName, noteAgentFolder } from './agentTabFolder';

const tab = () => ({}) as TerminalSession;

describe('agent tab folder', () => {
  it('names a folder by its last part, and a root whole', () => {
    expect(folderName('/Users/me/Work/workspace-mobile')).toBe('workspace-mobile');
    expect(folderName('/srv/app/')).toBe('app');
    expect(folderName('C:\\Users\\me\\proj')).toBe('proj');
    expect(folderName('C:\\')).toBe('C:');
    expect(folderName('~/work')).toBe('work');
    expect(folderName('/')).toBe('/');
  });

  it('keeps the folder of a local tab, which starts the shell there', () => {
    const session = tab();
    noteAgentFolder(session, {
      folder: '/Users/me/Work/app',
      launch: { folder: '', command: 'claude --settings x' },
    });
    expect(agentFolderOf(session)).toBe('/Users/me/Work/app');
  });

  it('keeps the folder an SSH tab changes to before the agent', () => {
    const session = tab();
    noteAgentFolder(session, { launch: { folder: '/srv/app', command: 'codex resume abc' } });
    expect(agentFolderOf(session)).toBe('/srv/app');
  });

  it('keeps nothing without an agent or a folder', () => {
    const plain = tab();
    noteAgentFolder(plain, { folder: '/srv/app' });
    noteAgentFolder(plain, { launch: { folder: '/srv/app', command: 'htop' } });
    expect(agentFolderOf(plain)).toBeUndefined();
    const home = tab();
    noteAgentFolder(home, { launch: { folder: '', command: 'claude' } });
    expect(agentFolderOf(home)).toBeUndefined();
  });
});
