# frozen_string_literal: true

ENV["RACK_ENV"] = "test"
require "minitest/autorun"
require "rack/test"
require "stringio"
require_relative "../app"
require_relative "../cli"

# A stand-in for the REST API: records each request, answers from a table.
class StandIn
  attr_reader :calls

  ROOM = { "name" => "standup", "region" => "global", "sid" => "rm_1", "createdAt" => "2026-12-09T07:00:00Z",
           "participantCount" => 2, "moderated" => false }.freeze
  ANN = { "sid" => "pa_1", "identity" => "ann", "name" => "Ann", "joinedAt" => "2026-12-09T07:00:01Z",
          "tracks" => [{ "sid" => "tr_1", "kind" => "audio", "source" => "microphone", "muted" => false, "layers" => [] }] }.freeze
  BOB = { "sid" => "pa_2", "identity" => "bob@example.com", "joinedAt" => "2026-12-09T07:00:02Z", "tracks" => [] }.freeze

  def initialize
    @calls = []
  end

  def call(verb, path, query, body)
    @calls << [verb, path, query, body && JSON.parse(body)]
    case [verb, path]
    in [:get, "/v1/rooms"] then [200, JSON.generate(data: [ROOM], nextCursor: nil)]
    in [:get, "/v1/rooms/standup"] then [200, JSON.generate(ROOM)]
    in [:get, "/v1/rooms/standup/participants"]
      # Two pages, to check that the cursor is followed.
      query["cursor"] ? [200, JSON.generate(data: [BOB], nextCursor: nil)] : [200, JSON.generate(data: [ANN], nextCursor: "c2")]
    in [:get, %r{\A/v1/rooms/}] | [:delete, %r{\A/v1/rooms/gone}]
      [404, JSON.generate(error: { code: "not_found", message: "The room is not open." })]
    in [:delete, _] | [:post, %r{/(mute|messages)\z}] then [204, ""]
    in [:post, "/v1/tokens"]
      [201, JSON.generate(token: "tok.#{body.length}", expiresAt: "2026-12-09T07:10:00Z", region: "global")]
    in [:get, "/v1/events"]
      events = (1..60).map { |i| { "id" => "evt_#{i}", "type" => "participant.joined", "created" => 1_796_799_700 + i,
                                   "data" => { "room" => { "name" => "standup" }, "participant" => { "identity" => "p#{i}" } } } }
      [200, JSON.generate(data: events, nextCursor: nil)]
    end
  end
end
