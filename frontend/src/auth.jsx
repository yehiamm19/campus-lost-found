import { createContext, useContext } from 'react';

export const AuthContext = createContext({
  user: null,
  ready: false,
  setUser: () => {},
  logout: async () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}
