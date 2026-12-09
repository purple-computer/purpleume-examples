class ApplicationController < ActionController::Base
  # Only browsers that support the features the page uses (ES modules, import maps).
  allow_browser versions: :modern
end
