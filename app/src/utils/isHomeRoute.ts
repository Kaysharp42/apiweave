/**
 * The Home page: a workspace's recent runs. Like Settings it is a page over the
 * canvas, so the nav keeps "home" selected only while the path is one.
 */
export const isHomeRoute = (pathname: string): boolean => pathname.endsWith("/home");
