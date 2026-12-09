# Connection tokens for a visit, signed locally (lib/purpleume_token.rb)
# without a request to purpleUMe.
module VisitTokens
  module_function

  # purpleume:excerpt start
  # A token for the visit's room. The controllers call this only for the
  # clinician, or for the patient of an admitted visit: before the clinician
  # presses Admit, the patient has no token and cannot enter the room.
  def mint(visit, identity)
    PurpleumeToken.mint_token(
      Purpleume.api_secret,
      room: visit.room, # a new room for each visit, made by the server
      identity: identity, # "patient" or "clinician", never from the browser
      name: identity == "patient" ? visit.patient_name : "Clinician",
      ttl: 600, # seconds to join; people already in the call stay connected
      # Written out: a token without grants allows everything.
      grants: {
        "publish" => true,
        "subscribe" => true,
        "sources" => %w[camera microphone],
        "message" => true # the chat beside the video
      }
    )
  end
  # purpleume:excerpt end
end
