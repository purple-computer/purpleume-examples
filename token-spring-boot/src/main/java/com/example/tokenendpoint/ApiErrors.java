package com.example.tokenendpoint;

import com.example.tokenendpoint.RestTokenService.PurpleumeApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/** Turns failures into JSON answers the page can show. */
@RestControllerAdvice
public class ApiErrors {
  private static final Logger log = LoggerFactory.getLogger(ApiErrors.class);

  public record ErrorBody(String error) {}

  /** A missing setting: a 500 that says what to set. */
  @ExceptionHandler(PurpleumeProperties.ConfigException.class)
  ResponseEntity<ErrorBody> config(PurpleumeProperties.ConfigException e) {
    log.error(e.getMessage());
    return ResponseEntity.status(500).body(new ErrorBody(e.getMessage()));
  }

  /** A secret of the wrong shape. */
  @ExceptionHandler(IllegalArgumentException.class)
  ResponseEntity<ErrorBody> badSecret(IllegalArgumentException e) {
    log.error(e.getMessage());
    return ResponseEntity.status(500).body(new ErrorBody(e.getMessage()));
  }

  /** POST /v1/tokens failed (TOKEN_MODE=rest): a 502, with the API's code and request id in the log. */
  @ExceptionHandler(PurpleumeApiException.class)
  ResponseEntity<ErrorBody> upstream(PurpleumeApiException e) {
    log.warn(e.getMessage());
    return ResponseEntity.status(502).body(new ErrorBody("purpleUMe answered " + e.code));
  }

  /** The API could not be reached in time. */
  @ExceptionHandler(org.springframework.web.client.ResourceAccessException.class)
  ResponseEntity<ErrorBody> unreachable(Exception e) {
    log.warn("purpleUMe did not answer: {}", e.getMessage());
    return ResponseEntity.status(502).body(new ErrorBody("purpleUMe did not answer"));
  }
}
