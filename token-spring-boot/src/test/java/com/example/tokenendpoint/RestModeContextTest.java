package com.example.tokenendpoint;

import static org.junit.jupiter.api.Assertions.assertInstanceOf;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

/** TOKEN_MODE=rest wires RestTokenService (and its RestClient) instead of the local signer. */
@SpringBootTest(properties = {"purpleume.token-mode=rest"})
class RestModeContextTest {
  @Autowired TokenService tokens;

  @Test
  void theRestServiceIsTheTokenService() {
    assertInstanceOf(RestTokenService.class, tokens);
  }
}
