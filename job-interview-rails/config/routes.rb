Rails.application.routes.draw do
  # Sign-in, scheduling and the list.
  root "pages#home"
  # The interviewers' pages need the session cookie.
  get "interview/:id" => "pages#interview", constraints: { id: /\h{10}/ }
  get "interview/:id/summary" => "pages#summary", constraints: { id: /\h{10}/ }
  # The candidate's page. The key is after # in the link: the browser keeps it.
  get "i/:id" => "pages#candidate", constraints: { id: /\h{10}/ }

  # 200 while the application is up; it does not touch Redis.
  get "healthz" => "rails/health#show", as: :rails_health_check

  scope "api", module: "api", defaults: { format: :json } do
    post "session" => "sessions#create"
    get "session" => "sessions#show"
    delete "session" => "sessions#destroy"

    # Interviewers and the candidate: the controller tells them apart.
    post "interviews/:id/token" => "tokens#create"
    # The candidate, with the key of their link.
    post "interviews/:id/consent" => "interviews#consent"

    # Interviewers.
    get "interviews" => "interviews#index"
    post "interviews" => "interviews#create"
    get "interviews/:id" => "interviews#show"
    get "interviews/:id/summary" => "interviews#summary"
    put "interviews/:id/scorecard" => "interviews#scorecard"
    post "interviews/:id/record" => "interviews#record"
    post "interviews/:id/remove" => "interviews#remove"

    # The recorder, with RECORDER_SECRET, and purpleUMe, with the webhook's signature.
    post "recordings" => "recordings#create"
    post "webhooks/purpleume" => "webhooks#create"
  end
end
