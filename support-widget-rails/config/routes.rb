Rails.application.routes.draw do
  get "healthz" => "health#show"

  # A demo page that stands for your customer's site, and the agents' console.
  root "pages#demo"
  get "agent" => "pages#agent"

  # What other sites load.
  get "widget.js" => "widget#widget", format: false
  get "widget/rtc.js" => "widget#sdk", format: false

  # The widget's routes: allowed sites only, no cookies (VisitorController).
  scope "api/visitor", controller: :visitor do
    post "call", action: :join_queue
    post "wait"
    post "end", action: :finish
    match "*any", action: :preflight, via: :options
  end

  # The console's routes: the agent's session cookie and a CSRF token in a header.
  scope "api/agent", controller: :agent do
    get "session", action: :session_state
    post "session", action: :sign_in
    delete "session", action: :sign_out
    get "queue"
    post "accept"
    post "token"
    post "end", action: :finish
  end
end
