/**
 * @jest-environment @happy-dom/jest-environment
 */
import React from 'react';
import { render, act, waitFor } from '@testing-library/react';
import { RecoilRoot, useRecoilValue } from 'recoil';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

import { AuthContextProvider, useAuthContext } from '../AuthContext';
import { useGetStartupConfig } from '~/data-provider/Endpoints';
import store from '~/store';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

const mockRequestGet = jest.fn();

jest.mock('librechat-data-provider', () => ({
  ...jest.requireActual('librechat-data-provider'),
  setTokenHeader: jest.fn(),
  apiBaseUrl: () => '',
  request: {
    get: (...args: unknown[]) => mockRequestGet(...(args as [string])),
  },
}));

jest.mock('~/store', () => {
  const { atom } = require('recoil');
  return {
    __esModule: true,
    default: {
      queriesEnabled: atom({ key: 'queriesEnabled', default: true }),
      user: atom({ key: 'user', default: undefined }),
    },
  };
});

let mockUserQueryReturnValue: {
  data: unknown;
  isError: boolean;
  error: Error | null;
} = {
  data: undefined,
  isError: false,
  error: null,
};

jest.mock('~/data-provider', () => ({
  useLoginUserMutation: jest.fn(() => ({ mutate: jest.fn() })),
  useLogoutUserMutation: jest.fn(() => ({ mutate: jest.fn() })),
  useGetUserQuery: jest.fn(() => mockUserQueryReturnValue),
  useGetRole: jest.fn(() => ({ data: null })),
  useListRoles: jest.fn(() => ({ data: undefined })),
}));

function BootFlowConsumer() {
  const { isAuthenticated } = useAuthContext();
  const queriesEnabled = useRecoilValue(store.queriesEnabled);
  const { data: config } = useGetStartupConfig();
  return (
    <div
      data-testid="boot-consumer"
      data-authenticated={String(isAuthenticated)}
      data-queries-enabled={String(queriesEnabled)}
      data-app-title={(config as { appTitle?: string } | undefined)?.appTitle ?? ''}
    />
  );
}

function renderBootFlow({ queriesEnabledInitial = false } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <RecoilRoot
        initializeState={(snap) => {
          snap.set(store.queriesEnabled, queriesEnabledInitial);
        }}
      >
        <MemoryRouter>
          <AuthContextProvider authConfig={{ loginRedirect: '/login' }}>
            <BootFlowConsumer />
          </AuthContextProvider>
        </MemoryRouter>
      </RecoilRoot>
    </QueryClientProvider>,
  );
}

describe('boot flow — config.json → session → isAuthenticated (T1 integration)', () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    mockNavigate.mockClear();
    mockRequestGet.mockReset();
    mockUserQueryReturnValue = { data: undefined, isError: false, error: null };
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('gates the /config.json fetch on the session check: session 200 → isAuthenticated → queriesEnabled → config.json', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({ appTitle: 'MyChat', interface: { agents: false }, modelSpecs: { list: [] } }),
    });

    let resolveSession: (value: unknown) => void;
    mockRequestGet.mockReturnValueOnce(
      new Promise((r) => {
        resolveSession = r as (value: unknown) => void;
      }),
    );

    const { getByTestId } = renderBootFlow({ queriesEnabledInitial: false });

    await act(async () => {
      await Promise.resolve();
    });

    const before = getByTestId('boot-consumer');
    expect(mockRequestGet).toHaveBeenCalledWith('/api/auth/session');
    expect(before.getAttribute('data-authenticated')).toBe('false');
    expect(before.getAttribute('data-queries-enabled')).toBe('false');
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      resolveSession!({});
    });

    await waitFor(() => {
      expect(getByTestId('boot-consumer').getAttribute('data-authenticated')).toBe('true');
    });

    const after = getByTestId('boot-consumer');
    expect(after.getAttribute('data-queries-enabled')).toBe('true');
    expect(fetchMock).toHaveBeenCalledWith('/config.json');
    expect(after.getAttribute('data-app-title')).toBe('MyChat');
  });

  it('does not authenticate or fetch config when the session check fails (401)', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ appTitle: 'MyChat', modelSpecs: { list: [] } }),
    });
    mockRequestGet.mockRejectedValueOnce({
      response: { status: 401 },
      message: 'Request failed with status code 401',
    });

    const { getByTestId } = renderBootFlow({ queriesEnabledInitial: false });

    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });

    const consumer = getByTestId('boot-consumer');
    expect(mockRequestGet).toHaveBeenCalledWith('/api/auth/session');
    expect(consumer.getAttribute('data-authenticated')).toBe('false');
    expect(consumer.getAttribute('data-queries-enabled')).toBe('false');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('navigates to /login when the session check fails with a non-401 error (e.g. backend unreachable)', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ appTitle: 'MyChat', modelSpecs: { list: [] } }),
    });

    mockRequestGet.mockRejectedValueOnce({
      response: { status: 502 },
      message: 'Request failed with status code 502',
    });

    const { getByTestId } = renderBootFlow({ queriesEnabledInitial: false });

    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });

    const consumer = getByTestId('boot-consumer');
    expect(mockRequestGet).toHaveBeenCalledWith('/api/auth/session');
    expect(consumer.getAttribute('data-authenticated')).toBe('false');
    expect(consumer.getAttribute('data-queries-enabled')).toBe('false');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/login', { replace: true });
  });
});
