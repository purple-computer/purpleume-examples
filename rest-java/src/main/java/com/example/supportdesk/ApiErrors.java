package com.example.supportdesk;

import com.example.supportdesk.PurpleumeRooms.PurpleumeApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.client.ResourceAccessException;

/** Turns failures into JSON answers the page can show. */
@RestControllerAdvice
public class ApiErrors {
  private static final Logger log = LoggerFactory.getLogger(ApiErrors.class);

  record Error(String error) {}

  @ExceptionHandler(PurpleumeProperties.ConfigException.class)
  ResponseEntity<Error> config(PurpleumeProperties.ConfigException e) {
    log.error(e.getMessage());
    return ResponseEntity.status(500).body(new Error(e.getMessage()));
  }

  /** An error answer of the REST API: a 502 with its code, the request id in the log. */
  @ExceptionHandler(PurpleumeApiException.class)
  ResponseEntity<Error> upstream(PurpleumeApiException e) {
    log.warn(e.getMessage());
    return ResponseEntity.status(502).body(new Error("purpleUMe answered " + e.code));
  }

  @ExceptionHandler(ResourceAccessException.class)
  ResponseEntity<Error> unreachable(ResourceAccessException e) {
    log.warn("purpleUMe did not answer: {}", e.getMessage());
    return ResponseEntity.status(502).body(new Error("purpleUMe did not answer"));
  }
}
