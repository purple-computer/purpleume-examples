declare global {
  namespace App {
    interface PageState {
      /** The student's link, handed from the start page to the tutor's lesson page. */
      studentLink?: string;
    }
  }
}

export {};
