// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '../../src/frontend/App';
import type { PrContext, ResolverError } from '../../src/shared/types';
import {
  mockAnalysisResponse,
  mockBootstrap,
  mockConnectionStatus,
  mockPrContext,
} from '../../src/frontend/mockData';

vi.mock('../../src/frontend/api', () => ({
  fetchBootstrap: vi.fn(),
  fetchAtlassianStatus: vi.fn(),
  fetchContext: vi.fn(),
  fetchAnalysis: vi.fn(),
  fetchIssueSuggestions: vi.fn(),
}));

import * as api from '../../src/frontend/api';

const mockedApi = vi.mocked(api);

function primeDefaults() {
  mockedApi.fetchBootstrap.mockResolvedValue({ bootstrap: mockBootstrap, mode: 'forge' });
  mockedApi.fetchAtlassianStatus.mockResolvedValue({
    mode: 'forge',
    result: { ok: true, data: mockConnectionStatus },
  });
  mockedApi.fetchContext.mockResolvedValue({
    mode: 'forge',
    result: { ok: true, data: mockPrContext },
  });
  mockedApi.fetchAnalysis.mockResolvedValue({
    mode: 'forge',
    result: { ok: true, data: mockAnalysisResponse },
  });
  mockedApi.fetchIssueSuggestions.mockResolvedValue({
    mode: 'forge',
    result: { ok: true, data: [] },
  });
}

describe('PR Context Companion UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    primeDefaults();
  });

  it('renders the PR and every supporting context panel', async () => {
    render(<App />);

    expect(
      await screen.findByRole('heading', { name: /add passwordless login via magic link/i })
    ).toBeTruthy();
    expect(screen.getByText('Auth Architecture Requirements')).toBeTruthy();
    expect(screen.getByText('Magic link expiry redirect loop')).toBeTruthy();
    expect(screen.getByText('src/auth/magic-link.ts')).toBeTruthy();
    expect(screen.getByText(/diff was cut to the size limit/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /run analysis/i })).toBeTruthy();
  });

  it('shows a preview banner when the Forge resolver is unavailable', async () => {
    mockedApi.fetchBootstrap.mockResolvedValue({ bootstrap: mockBootstrap, mode: 'mock' });
    mockedApi.fetchAtlassianStatus.mockResolvedValue({
      mode: 'mock',
      result: { ok: true, data: mockConnectionStatus },
    });
    mockedApi.fetchContext.mockResolvedValue({
      mode: 'mock',
      result: { ok: true, data: mockPrContext },
    });

    render(<App />);

    expect(await screen.findByText(/preview data\./i)).toBeTruthy();
    expect(screen.getByText(/Sample data for local review/i)).toBeTruthy();
  });

  it('shows explicit empty states when sources return nothing', async () => {
    const emptyContext: PrContext = {
      ...mockPrContext,
      jiraIssues: [],
      confluenceDocuments: [],
      historicalBugs: [],
      changedFiles: [],
      issueKeyCandidates: [],
      limitations: [],
    };
    mockedApi.fetchContext.mockResolvedValue({
      mode: 'forge',
      result: { ok: true, data: emptyContext },
    });

    render(<App />);

    expect(await screen.findByText(/no jira keys were found/i)).toBeTruthy();
    expect(screen.getByText(/no linked jira issues were retrieved/i)).toBeTruthy();
    expect(screen.getByText(/no confluence documents were retrieved/i)).toBeTruthy();
    expect(screen.getByText(/no historical bugs were retrieved/i)).toBeTruthy();
    expect(screen.getByText(/no changed files were retrieved/i)).toBeTruthy();
  });

  it('runs analysis and renders findings with evidence and reviewer questions', async () => {
    render(<App />);

    const runButton = await screen.findByRole('button', { name: /run analysis/i });
    fireEvent.click(runButton);

    expect(
      await screen.findByText(/expiry duration may differ from the acceptance criterion/i)
    ).toBeTruthy();
    expect(
      screen.getByText(/should the magic link expire after 30 minutes/i)
    ).toBeTruthy();
    expect(screen.getByText('Potential gap')).toBeTruthy();
    expect(mockedApi.fetchAnalysis).toHaveBeenCalledTimes(1);
  });

  it('adds a manually supplied Jira key to the next context request', async () => {
    render(<App />);

    await screen.findByRole('heading', { name: /add passwordless login via magic link/i });
    fireEvent.change(screen.getByLabelText(/add a jira issue/i), {
      target: { value: 'prj-500' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }));

    await waitFor(() => {
      expect(mockedApi.fetchContext).toHaveBeenLastCalledWith({
        manualIssueKeys: ['PRJ-500'],
        siteId: undefined,
      });
    });
  });

  it('shows a retryable error and recovers on retry', async () => {
    const error: ResolverError = {
      code: 'timeout',
      message: 'The pull request context timed out.',
      retryable: true,
    };
    mockedApi.fetchContext
      .mockResolvedValueOnce({ mode: 'forge', result: { ok: false, error } })
      .mockResolvedValue({
        mode: 'forge',
        result: { ok: true, data: mockPrContext },
      });

    render(<App />);

    expect(await screen.findByText(/timed out/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));

    expect(
      await screen.findByRole('heading', { name: /add passwordless login via magic link/i })
    ).toBeTruthy();
  });
});
