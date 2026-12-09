Rails.application.routes.draw do
  get "healthz" => "health#show"

  root "pages#home"
  # The clinician's page: sign in, create visits, the lobby, Admit, the visit.
  get "clinic" => "pages#clinic"
  # The patient's link, then their page: device check, waiting room, the visit.
  get "v/:key" => "patient#open", as: :patient_link
  get "visit" => "pages#visit", as: :visit_page

  # The clinic's JSON routes: the clinician's session and a CSRF token in a header.
  scope "api/clinic", controller: :clinic do
    get "session", action: :session_state
    post "session", action: :sign_in
    delete "session", action: :sign_out
    get "visits", action: :index
    post "visits", action: :create
    post "visits/:id/admit", action: :admit
    post "visits/:id/token", action: :token
    post "visits/:id/end", action: :finish
  end

  # The patient's JSON routes: the session from their link.
  scope "api/visit", controller: :patient do
    get "/", action: :show
    post "wait"
    post "leave"
    post "token"
  end

  # purpleUMe's webhook: checked by its signature, not by a CSRF token.
  post "webhooks/purpleume" => "purpleume_webhooks#create"
end
