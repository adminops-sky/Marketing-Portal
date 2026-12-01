const collectionProviderNames: Record<string, string> = {
  scrapecreators: 'ScrapeCreators',
  creatorcrawl: 'CreatorCrawl',
}

export function sourceProviderName(provider: string) {
  if (Object.hasOwn(collectionProviderNames,provider)) return collectionProviderNames[provider]
  return provider === 'fixture' ? 'Demo fixture' : 'Provider unavailable'
}
