package com.example.tokenendpoint;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** GET /healthz for the platform's health check. It reads no setting. */
@RestController
public class HealthController {
  @GetMapping("/healthz")
  public String healthz() {
    return "ok";
  }
}
