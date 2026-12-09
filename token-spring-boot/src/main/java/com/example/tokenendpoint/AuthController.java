package com.example.tokenendpoint;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * POST /api/login {name, passcode}: a stand-in for your sign-in (Spring
 * Security form login, OAuth2 login or your identity provider). The host
 * passcode gives the role HOST, the viewer passcode VIEWER. The identity is
 * made here, once, and stays the same for every token of this session.
 */
@RestController
public class AuthController {
  private final PurpleumeProperties props;
  private final SecurityContextRepository contexts;

  public AuthController(PurpleumeProperties props, SecurityContextRepository contexts) {
    this.props = props;
    this.contexts = contexts;
  }

  record Login(String name, String passcode) {}

  record Me(String name, String role, List<String> rooms) {}

  @PostMapping("/api/login")
  public ResponseEntity<?> login(@RequestBody Login body, HttpServletRequest request, HttpServletResponse response) {
    if (props.hostPasscode() == null || props.hostPasscode().length() < 12) {
      throw new PurpleumeProperties.ConfigException("Set HOST_PASSCODE (12 characters or more) on the server");
    }
    var name = cleanName(body.name());
    if (name.isEmpty()) return ResponseEntity.badRequest().body(new ApiErrors.ErrorBody("name: 1 to 40 characters"));
    String role;
    if (same(body.passcode(), props.hostPasscode())) role = "HOST";
    else if (props.viewerPasscode() != null && props.viewerPasscode().length() >= 12 && same(body.passcode(), props.viewerPasscode())) role = "VIEWER";
    else return ResponseEntity.status(403).body(new ApiErrors.ErrorBody("wrong passcode"));

    var user = new RoomUser("user-" + UUID.randomUUID(), name, role);
    var auth = UsernamePasswordAuthenticationToken.authenticated(user, null, List.of(new SimpleGrantedAuthority("ROLE_" + role)));
    // A new session id at sign-in, so a session id planted before it is worthless.
    if (request.getSession(false) != null) request.changeSessionId();
    var context = SecurityContextHolder.createEmptyContext();
    context.setAuthentication(auth);
    SecurityContextHolder.setContext(context);
    contexts.saveContext(context, request, response);
    return ResponseEntity.ok(new Me(name, role, props.rooms()));
  }

  /** A display name: trimmed, without control characters, at most 40 characters. */
  static String cleanName(String value) {
    if (value == null) return "";
    var s = value.replaceAll("[\\p{Cc}\\p{Cf}]", "").trim();
    return s.codePointCount(0, s.length()) > 40 ? s.substring(0, s.offsetByCodePoints(0, 40)) : s;
  }

  /** Compares two passcodes in constant time. */
  static boolean same(String given, String expected) {
    if (given == null || expected == null) return false;
    return MessageDigest.isEqual(given.getBytes(StandardCharsets.UTF_8), expected.getBytes(StandardCharsets.UTF_8));
  }
}
