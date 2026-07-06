import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RecoilRoot } from 'recoil';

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

import { useGetStartupConfig } from '../queries';

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <RecoilRoot>{children}</RecoilRoot>
    </QueryClientProvider>
  );
};

const validConfig = {
  appTitle: 'MyChat',
  interface: { agents: false },
  modelSpecs: { list: [] },
};

describe('useGetStartupConfig — /config.json fetcher (U3 regression)', () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('fetches /config.json and returns the parsed startup config', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(validConfig),
    });

    const { result } = renderHook(() => useGetStartupConfig(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/config.json');
    });

    await waitFor(() => {
      expect(result.current.data).toEqual(expect.objectContaining({ appTitle: 'MyChat' }));
    });
  });

  it('errors with "Failed to load config.json: 404" when the response is not ok', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 404 });

    const { result } = renderHook(() => useGetStartupConfig(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });

    expect(result.current.error).toEqual(new Error('Failed to load config.json: 404'));
    expect(fetchMock).toHaveBeenCalledWith('/config.json');
  });
});
