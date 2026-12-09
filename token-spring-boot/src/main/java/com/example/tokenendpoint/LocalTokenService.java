package com.example.tokenendpoint;

import com.example.tokenendpoint.PurpleumeToken.Claims;
import java.time.Clock;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

/**
 * Signs the token in the JVM with the Ed25519 key derived from the API key
 * secret. No request goes to purpleUMe. The default (TOKEN_MODE=local).
 */
@Service
@ConditionalOnProperty(name = "purpleume.token-mode", havingValue = "local", matchIfMissing = true)
public class LocalTokenService implements TokenService {
  private final PurpleumeProperties props;
  private final Clock clock;

  public LocalTokenService(PurpleumeProperties props, Clock clock) {
    this.props = props;
    this.clock = clock;
  }

  @Override
  public String mint(TokenRequest r) {
    long now = clock.instant().getEpochSecond();
    var claims = new Claims(
        null, null, // iss and aud: set by signClaims from the secret
        r.identity(),
        PurpleumeToken.newJti(),
        now, now, now + r.ttlSeconds(),
        r.room(),
        "global", // the one region; clients pick the nearest edge themselves
        r.name(),
        null,
        r.grants(),
        null, null, null);
    return PurpleumeToken.signClaims(props.requireSecret(), claims);
  }
}
