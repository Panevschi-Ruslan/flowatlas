/**
 * Publishing and receiving across message transports.
 *
 * Each transport is described rather than parsed: which call publishes, which
 * argument names the channel, which decorators mark a handler. A project with
 * its own bus describes one in configuration instead.
 */
export const PACKAGE_NAME = '@flowatlas/adapters-broker';

export { brokerSpecsFor, brokersPass, extractBrokers } from './brokers-pass.js';
export { extractStreamRelays, streamRelaysPass } from './stream-relays.js';
export { brokerAdapters, createCustomBrokerAdapter, socketio } from './adapters/index.js';
export { nameWithin } from './address.js';
export type {
  BrokerSpec,
  ChannelPrefix,
  ConsumerPattern,
  EndpointCarrier,
  SubscriberPattern,
} from './adapters/index.js';
export { declaredAs, handedBackBy, hasAcknowledgement, libraryEvidence, methodMatches, receiverIsFrom, replyAt, targetOfHandler, type ReceiverEvidence } from './call-site.js';
export { HandedBackReads } from './handed-back.js';
export { noteUnreadMessages, transportsOfPackage } from './unread-messages.js';
export { isBrowserDrawn, markBrowserDrawn } from './browser-drawn.js';
export { isResolved, resolveChannelName, shapeChannelNames, trimEndpoint, withoutEmptyNames } from './channel-name.js';
export type {
  ChannelResolution,
  ChannelShaping,
  ChannelVia,
  ResolvedChannel,
  UnresolvedChannel,
} from './channel-name.js';
export { endpointShapingAt, endpointUnstatedAt, isUnreadable, unreadableEndpointRow } from './endpoint.js';
export type { Endpoint, EndpointShaping } from './endpoint.js';
export { pairKey, readBrokerMarkers } from './markers.js';
export { quoteOf, rowAbout } from './row-site.js';
export { BROKER_SCHEMES } from './server-schemes.js';
export { helperPublishesPass } from './helper-publishes.js';
export { messageTypesPass, readMessageType, readMessageTypes, readSelections, readSubscription } from './message-type.js';
export type { ChosenHandler, MessageTypeHost, MessageTypeReading, ReadSelection, SelectionLookup, SelectionOptions, SelectionReading } from './message-type.js';
export type { RowSite } from './row-site.js';

import type { AdapterRegistry } from '@flowatlas/core';
import { brokerAdapters } from './adapters/index.js';
import { withSourceEvidence } from './dev-evidence.js';

export { devEvidenceOf } from './dev-evidence.js';
export type { DevEvidence } from './dev-evidence.js';

/**
 * Every description, each detected with the evidence of the service's source
 * where only a package declared for the build switches it on (R205).
 */
export const registerBrokerAdapters = (registry: AdapterRegistry): AdapterRegistry =>
  registry.registerAll('broker', brokerAdapters.map(withSourceEvidence));
