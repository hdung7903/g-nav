// Shared protocol constants (watch <-> phone side service).
export const MANEUVER = {
  DEPART: 'depart',
  STRAIGHT: 'straight',
  SLIGHT_LEFT: 'slight-left',
  LEFT: 'left',
  SHARP_LEFT: 'sharp-left',
  SLIGHT_RIGHT: 'slight-right',
  RIGHT: 'right',
  SHARP_RIGHT: 'sharp-right',
  UTURN: 'uturn',
  ROUNDABOUT: 'roundabout',
  ARRIVE: 'arrive',
}

export const METHOD = {
  GET_ROUTE: 'GET_ROUTE',
  GET_DESTINATION: 'GET_DESTINATION',
}

export const ERROR = {
  NO_DESTINATION: 'NO_DESTINATION',
  NO_ROUTE: 'NO_ROUTE',
  NETWORK: 'NETWORK',
  BAD_REQUEST: 'BAD_REQUEST',
  UNKNOWN_METHOD: 'UNKNOWN_METHOD',
}

export const PROFILE = ['foot', 'bike', 'car']
