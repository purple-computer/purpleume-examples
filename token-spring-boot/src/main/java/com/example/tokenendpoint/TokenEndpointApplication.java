package com.example.tokenendpoint;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

@SpringBootApplication
@ConfigurationPropertiesScan
public class TokenEndpointApplication {
  public static void main(String[] args) {
    SpringApplication.run(TokenEndpointApplication.class, args);
  }
}
