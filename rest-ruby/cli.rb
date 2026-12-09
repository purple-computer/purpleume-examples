# frozen_string_literal: true

# The same REST calls as the console, from a terminal:
#
#   ruby cli.rb rooms
#   ruby cli.rb participants standup
#   ruby cli.rb mute standup alice            (unmute standup alice to lift it)
#   ruby cli.rb remove standup alice --ban
#   ruby cli.rb message standup "We close in five minutes"
#   ruby cli.rb close standup
#   ruby cli.rb events 60                      (the last 60 minutes)
#
# It reads PURPLEUME_API_SECRET from the environment.

require_relative "lib/purpleume_api"

module Cli
  USAGE = "usage: ruby cli.rb rooms | participants ROOM | mute ROOM IDENTITY | unmute ROOM IDENTITY | " \
          "remove ROOM IDENTITY [--ban] | message ROOM TEXT | close ROOM | events [MINUTES]"

  module_function

  # Returns the exit code.
  def run(argv, api, out: $stdout, err: $stderr)
    command, *args = argv
    case [command, args.length]
    in ["rooms", 0]
      api.rooms.each { |r| out.puts "#{r["name"]}\t#{r["participantCount"]} in the room\tsince #{r["createdAt"]}" }
    in ["participants", 1]
      api.participants(args[0]).each do |p|
        tracks = (p["tracks"] || []).map { |t| t["source"] + (t["muted"] ? " (muted)" : "") }.join(", ")
        out.puts "#{p["identity"]}\t#{p["name"]}\t#{tracks}"
      end
    in ["mute" | "unmute", 2]
      api.mute(args[0], args[1], muted: command == "mute", sources: ["microphone"])
      out.puts "#{command == "mute" ? "Muted" : "Unmuted"} #{args[1]}'s microphone"
    in ["remove", 2 | 3]
      ban = args[2] == "--ban"
      api.remove(args[0], args[1], ban: ban)
      out.puts "Removed #{args[1]}#{" and banned them from this room" if ban}"
    in ["message", 2]
      api.send_message(args[0], args[1])
      out.puts "Sent"
    in ["close", 1]
      api.close(args[0])
      out.puts "Closed #{args[0]}"
    in ["events", 0 | 1]
      api.events(since: Time.now - (Integer(args[0] || "60") * 60)).each do |e|
        out.puts "#{Time.at(e["created"]).utc.strftime("%H:%M:%S")}\t#{e["type"]}\t#{e.dig("data", "room", "name")}\t#{e.dig("data", "participant", "identity")}"
      end
    else
      err.puts USAGE
      return 2
    end
    0
  rescue PurpleumeApi::Error => e
    err.puts "#{e.code}: #{e.message}"
    1
  end
end

if $PROGRAM_NAME == __FILE__
  secret = ENV.fetch("PURPLEUME_API_SECRET", "").strip
  abort "Set PURPLEUME_API_SECRET" if secret.empty?
  exit Cli.run(ARGV, PurpleumeApi.new(secret))
end
