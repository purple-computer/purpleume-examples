Rails.application.routes.draw do
  get "healthz" => "health#show"

  # A new meeting link, made with the host passcode.
  root "meetings#new"
  post "meetings" => "meetings#create"

  # The meeting link: the lobby and the call. The page posts the name, then asks for tokens.
  get "m/:id" => "meetings#show", as: :meeting
  post "m/:id/join" => "meetings#join", as: :join_meeting
  post "m/:id/token" => "meetings#token", as: :meeting_token
end
