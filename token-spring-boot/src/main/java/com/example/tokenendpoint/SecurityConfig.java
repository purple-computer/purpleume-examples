package com.example.tokenendpoint;

import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;
import org.springframework.security.web.authentication.logout.HttpStatusReturningLogoutSuccessHandler;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextRepository;

/**
 * Who may reach what. The token endpoint needs a signed-in user; the page,
 * the sign-in and /healthz do not. The session cookie carries the sign-in,
 * and CSRF protection for a JavaScript page (the XSRF-TOKEN cookie, sent back
 * in the X-XSRF-TOKEN header) keeps other sites from posting with it.
 */
@Configuration
public class SecurityConfig {

  @Bean
  SecurityFilterChain filterChain(HttpSecurity http) throws Exception {
    http
        .authorizeHttpRequests(a -> a
            .requestMatchers("/api/rooms/**").authenticated()
            .anyRequest().permitAll())
        .csrf(csrf -> csrf.spa())
        // An API: 401 instead of a redirect to a login page or a Basic prompt.
        .exceptionHandling(e -> e.authenticationEntryPoint(new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED)))
        .securityContext(c -> c.securityContextRepository(securityContextRepository()))
        .formLogin(f -> f.disable())
        .httpBasic(b -> b.disable())
        .logout(l -> l.logoutUrl("/api/logout").logoutSuccessHandler(new HttpStatusReturningLogoutSuccessHandler(HttpStatus.NO_CONTENT)));
    return http.build();
  }

  /** Where AuthController saves the sign-in: the HTTP session. */
  @Bean
  SecurityContextRepository securityContextRepository() {
    return new HttpSessionSecurityContextRepository();
  }

  /**
   * No user names and passwords in Spring Security: AuthController signs in.
   * This bean also keeps Spring Boot from making a default user.
   */
  @Bean
  UserDetailsService noUsers() {
    return username -> {
      throw new UsernameNotFoundException(username);
    };
  }

  @Bean
  Clock clock() {
    return Clock.systemUTC();
  }
}
