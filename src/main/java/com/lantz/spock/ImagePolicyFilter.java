package com.lantz.spock;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.URI;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Says where Spock's pages may load pictures from (spock#19): the page's own site, pictures held in
 * the page (attachments), and the router, which serves the pictures it generates. An answer is
 * Markdown from a model and may hold an image whose address a fetched web page chose; without this
 * the browser would request it, and the address can carry the chat's text to another site.
 */
@Component
public class ImagePolicyFilter extends OncePerRequestFilter {

  private final String policy;

  /**
   * Creates the filter.
   *
   * @param routerUrl the router's URL ({@code cluster.router.url}); blank for none
   * @param routerPublicUrl the router's HTTPS URL ({@code cluster.router.public-url}); blank for
   *     none
   */
  public ImagePolicyFilter(
      @Value("${cluster.router.url:}") final String routerUrl,
      @Value("${cluster.router.public-url:}") final String routerPublicUrl) {
    super();
    this.policy =
        Stream.concat(
                Stream.of("img-src 'self' data: blob:"),
                Stream.of(routerUrl, routerPublicUrl).map(ImagePolicyFilter::origin))
            .filter(part -> !part.isEmpty())
            .distinct()
            .collect(Collectors.joining(" "));
  }

  /** The scheme, host and port of a URL, or "" for a blank or unusable one. */
  static String origin(final String url) {
    if (url.isBlank()) return "";
    try {
      final URI uri = URI.create(url.strip());
      if (uri.getScheme() == null || uri.getHost() == null) return "";
      return uri.getScheme()
          + "://"
          + uri.getHost()
          + (uri.getPort() < 0 ? "" : ":" + uri.getPort());
    } catch (IllegalArgumentException e) {
      return "";
    }
  }

  /** The header's value. */
  String policy() {
    return policy;
  }

  @Override
  protected void doFilterInternal(
      final HttpServletRequest request, final HttpServletResponse response, final FilterChain chain)
      throws ServletException, IOException {
    response.setHeader("Content-Security-Policy", policy);
    chain.doFilter(request, response);
  }
}
