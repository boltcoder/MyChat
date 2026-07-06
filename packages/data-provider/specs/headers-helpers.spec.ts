import axios from 'axios';
import { getTokenHeader, setTokenHeader } from '../src/headers-helpers';

describe('setTokenHeader', () => {
  afterEach(() => {
    delete axios.defaults.headers.common['Authorization'];
  });

  it('is a no-op — does not set the Authorization header (cookie carries auth)', () => {
    setTokenHeader('my-token');
    expect(axios.defaults.headers.common['Authorization']).toBeUndefined();
    expect(getTokenHeader()).toBeUndefined();
  });

  it('is a no-op — does not delete an existing Authorization header', () => {
    axios.defaults.headers.common['Authorization'] = 'Bearer old-token';
    setTokenHeader(undefined);
    expect(axios.defaults.headers.common['Authorization']).toBe('Bearer old-token');
    expect(getTokenHeader()).toBe('Bearer old-token');
  });

  it('is a no-op when clearing an already absent header', () => {
    setTokenHeader(undefined);
    expect(axios.defaults.headers.common['Authorization']).toBeUndefined();
  });
});
