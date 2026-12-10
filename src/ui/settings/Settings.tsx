import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { PromptTemplates } from './PromptTemplates';
import { McpServers } from './McpServers';
import { Plugins } from './Plugins';
import { SoulEditor } from './SoulEditor';
import { ThemeSelector } from './ThemeSelector';
import { NotificationSettings } from './NotificationSettings';
import { Repositories } from './Repositories';
import { PrReviewTrackBindings } from './PrReviewTrackBindings';
import { AgentsSettings } from './AgentsSettings';
import { SkillsSettings } from './SkillsSettings';
import { IssueTracking } from './IssueTracking';
import { PermissionSettings } from './PermissionSettings';
import { DefaultAiCliSettings } from './DefaultAiCliSettings';
import { DispatchModelSettings } from './DispatchModelSettings';
import { PrReviewSettings } from './PrReviewSettings';
import { PrMonitorFilterSettings } from './PrMonitorFilterSettings';
import { AvailableClisSettings } from './AvailableClisSettings';
import { BackupSettings } from './BackupSettings';
import { LaunchAppsSettings } from './LaunchAppsSettings';
import { ProfileSettings } from './ProfileSettings';

type Tab = 'general' | 'profile' | 'repositories' | 'mcp' | 'plugins' | 'templates' | 'agents' | 'skills' | 'issue-tracking';

export const SETTINGS_TABS: { id: Tab; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'profile', label: 'Profile' },
  { id: 'agents', label: 'Agents' },
  { id: 'skills', label: 'Skills' },
  { id: 'mcp', label: 'MCP' },
  { id: 'plugins', label: 'Plugins' },
  { id: 'templates', label: 'Templates' },
  { id: 'repositories', label: 'Repositories' },
  { id: 'issue-tracking', label: 'Issue Tracking' },
];

const VALID_TABS = new Set<string>(SETTINGS_TABS.map((t) => t.id));

export function Settings() {
  const { tab } = useParams<{ tab: string }>();
  const navigate = useNavigate();
  const [reposVersion, setReposVersion] = useState(0);

  const activeTab: Tab = VALID_TABS.has(tab ?? '') ? (tab as Tab) : 'general';

  return (
    <div className="max-w-4xl mx-auto px-3 md:px-6 py-8">
      <header className="flex flex-col md:flex-row md:items-center gap-2 md:gap-4 mb-6">
        <h1 className="text-xl font-semibold">Settings</h1>
        <div className="flex items-center gap-0.5 overflow-x-auto md:overflow-visible">
          {SETTINGS_TABS.map(({ id, label }) => (
            <button
              key={id}
              onClick={() => navigate(`/settings/${id}`)}
              className={`shrink-0 whitespace-nowrap px-3 py-1 text-xs font-medium rounded transition-colors ${
                activeTab === id
                  ? 'bg-gray-800 text-gray-100'
                  : 'text-gray-500 hover:text-gray-300 hover:bg-gray-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {activeTab === 'general' && (
        <div className="space-y-6">
          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <ThemeSelector />
          </section>

          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <NotificationSettings />
          </section>

          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <DefaultAiCliSettings />
          </section>

          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <DispatchModelSettings />
          </section>

          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <PrReviewSettings />
          </section>

          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <PrMonitorFilterSettings />
          </section>

          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <AvailableClisSettings />
          </section>

          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <BackupSettings />
          </section>

          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <SoulEditor />
          </section>

          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <LaunchAppsSettings />
          </section>
        </div>
      )}

      {activeTab === 'profile' && (
        <div className="space-y-6">
          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <ProfileSettings />
          </section>
        </div>
      )}

      {activeTab === 'repositories' && (
        <div className="space-y-6">
          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <Repositories onChange={() => setReposVersion((v) => v + 1)} />
          </section>

          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <PrReviewTrackBindings key={reposVersion} />
          </section>
        </div>
      )}

      {activeTab === 'mcp' && (
        <div className="space-y-6">
          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <McpServers />
          </section>
        </div>
      )}

      {activeTab === 'plugins' && (
        <div className="space-y-6">
          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <Plugins />
          </section>
        </div>
      )}

      {activeTab === 'templates' && (
        <div className="space-y-6">
          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <PromptTemplates />
          </section>
        </div>
      )}

      {activeTab === 'agents' && <AgentsSettings />}

      {activeTab === 'skills' && <SkillsSettings />}

      {activeTab === 'issue-tracking' && (
        <div className="space-y-6">
          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <IssueTracking />
          </section>
          <section className="bg-gray-900 border border-gray-800 rounded-lg p-3 md:p-6">
            <PermissionSettings />
          </section>
        </div>
      )}
    </div>
  );
}
