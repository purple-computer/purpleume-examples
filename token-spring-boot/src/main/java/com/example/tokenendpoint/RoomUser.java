package com.example.tokenendpoint;

import java.io.Serializable;

/**
 * The signed-in user, kept in the session as the principal. In your
 * application this is your own user: the identity is your user id.
 *
 * @param identity the participant identity in every room, made once at sign-in
 * @param name     the display name
 * @param role     HOST or VIEWER; Spring Security sees it as ROLE_HOST or ROLE_VIEWER
 */
public record RoomUser(String identity, String name, String role) implements Serializable {}
