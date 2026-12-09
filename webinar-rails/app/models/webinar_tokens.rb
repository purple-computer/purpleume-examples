# Tokens for the webinar room by role, signed locally (lib/purpleume_token.rb)
# without a request to purpleUMe.
module WebinarTokens
  module_function

  def mint(person)
    PurpleumeToken.mint_token(
      Purpleume.api_secret,
      room: Purpleume.room,
      identity: person[:identity],
      name: person[:name],
      ttl: 600, # seconds to join; the SDK asks again through getToken when it reconnects
      # Written out: a token without grants allows everything. Attendees
      # watch and listen; the message grant lets them send questions.
      grants:
        if person[:role] == "presenter"
          { "publish" => true, "subscribe" => true, "sources" => %w[camera microphone screen], "message" => true }
        else
          { "publish" => false, "subscribe" => true, "sources" => [], "message" => true }
        end
    )
  end
end
