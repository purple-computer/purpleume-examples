package com.example.tokenendpoint;

import com.example.tokenendpoint.PurpleumeToken.Grants;

/** Makes a connection token. Two beans implement it; TOKEN_MODE chooses one. */
public interface TokenService {

  /** What goes into one token: one identity, one room, a lifetime and the grants. */
  record TokenRequest(String room, String identity, String name, long ttlSeconds, Grants grants) {}

  String mint(TokenRequest request);
}
