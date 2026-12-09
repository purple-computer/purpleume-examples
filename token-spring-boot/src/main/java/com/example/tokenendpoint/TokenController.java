package com.example.tokenendpoint;

import com.example.tokenendpoint.PurpleumeToken.Grants;
import com.example.tokenendpoint.TokenService.TokenRequest;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * POST /api/rooms/{room}/token: a connection token for the signed-in user.
 * The web page calls it to join and again from getToken when the SDK
 * reconnects; an Android or iOS app calls it the same way.
 */
@RestController
public class TokenController {
  private final PurpleumeProperties props;
  private final TokenService tokens;

  public TokenController(PurpleumeProperties props, TokenService tokens) {
    this.props = props;
    this.tokens = tokens;
  }

  record TokenAnswer(String token, String room, String identity) {}

  // purpleume:excerpt start
  @PostMapping("/api/rooms/{room}/token")
  public ResponseEntity<?> token(@PathVariable String room, @AuthenticationPrincipal RoomUser user) {
    // Which room: only the rooms of this app. In your application, check the
    // user's membership in your database here.
    if (!props.rooms().contains(room) || !PurpleumeToken.ROOM.matcher(room).matches()) {
      return ResponseEntity.status(403).body(new ApiErrors.ErrorBody("you may not enter this room"));
    }
    // Who: the identity and name from the session, never from the request.
    var token = tokens.mint(new TokenRequest(room, user.identity(), user.name(), props.ttl().toSeconds(), grantsFor(user.role())));
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new TokenAnswer(token, room, user.identity()));
  }

  /**
   * The grants of each role, every member written out: anything left out is
   * allowed. Nobody sends messages here (the page has no chat).
   */
  static Grants grantsFor(String role) {
    return "HOST".equals(role)
        ? new Grants(true, true, List.of("camera", "microphone", "screen"), false)
        : new Grants(false, true, List.of(), false);
  }
  // purpleume:excerpt end
}
